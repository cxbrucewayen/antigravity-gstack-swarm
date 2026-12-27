// In-memory transitions. Call only inside a ledger transaction or on a private snapshot.
import { normalizeRole } from '../contracts/identity.mjs';
import { appendEvent } from './ledger.mjs';
import { actorOf, normalizeHost, normalizePathSpec, normalizePriority, TERMINAL_TASK_STATUSES } from './schema.mjs';

export function taskById(ledger, id) {
  const task = ledger.tasks.find(item => item.id === id);
  if (!task) throw new Error('Unknown task: ' + id);
  return task;
}

export function insert(ledger, input) {
  const title = String(input.title || '').trim();
  if (!title || input.title === true) throw new Error('Task title is required.');
  const dependsOn = [...new Set(input.dependsOn || [])];
  for (const dependency of dependsOn) taskById(ledger, dependency);
  const id = input.id || 'TASK-' + String(ledger.nextTaskNumber).padStart(3, '0');
  if (!/^[a-zA-Z0-9][\w.-]{0,99}$/.test(id)) throw new Error('Invalid task ID.');
  if (ledger.tasks.some(item => item.id === id)) throw new Error('Task already exists: ' + id);
  ledger.nextTaskNumber = Math.max(ledger.nextTaskNumber + 1, Number(/^TASK-(\d+)$/.exec(id)?.[1] || 0) + 1);
  const createdAt = new Date().toISOString();
  const task = {
    id, title, description: String(input.description || ''), priority: normalizePriority(input.priority),
    host: normalizeHost(input.host), role: normalizeRole(input.role), dependsOn,
    allowPaths: (input.allowPaths || []).map(normalizePathSpec), denyPaths: (input.denyPaths || []).map(normalizePathSpec),
    kind: input.reviewId ? 'review' : 'task', reviewId: input.reviewId || null, expertId: input.expertId || null,
    status: 'queued', attempts: 0, assignee: null, result: null, createdAt, updatedAt: createdAt,
  };
  ledger.tasks.push(task);
  appendEvent(ledger, { type: 'task-added', taskId: id, actor: input.createdBy || null });
  return task;
}

export function transition(ledger, task, status, event) {
  task.status = status;
  task.updatedAt = new Date().toISOString();
  if (status !== 'claimed') task.assignee = null;
  if (task.reviewId) {
    const review = ledger.reviews.find(item => item.id === task.reviewId);
    const slot = review.experts.find(item => item.taskId === task.id);
    const verdict = task.result?.verdict || null;
    Object.assign(slot, {
      status: ({ PASS: 'passed', FINDINGS: 'findings', BLOCKED: 'blocked' })[verdict] || status,
      verdict, summary: task.result?.summary || '', evidence: task.result?.evidence || [],
    });
    review.status = 'running';
    review.updatedAt = task.updatedAt;
    delete review.gate;
  }
  appendEvent(ledger, { taskId: task.id, status, ...event });
  return task;
}

export function actorKey(actor) {
  return JSON.stringify([actor.host, actor.role, actor.sessionId, actor.agentId]);
}

export function sameActor(a, b) {
  return Boolean(a?.host && a.sessionId && b && actorKey(a) === actorKey(b));
}

export function leaseUntil(seconds = 900) {
  const value = Number(seconds);
  if (!Number.isInteger(value) || value < 1 || value > 86400 || seconds === true) throw new Error('Invalid lease duration (1-86400).');
  return new Date(Date.now() + value * 1000).toISOString();
}

export function take(ledger, task, input) {
  const actor = actorOf(input);
  if (task.status !== 'queued') throw new Error('Task ' + task.id + ' is ' + task.status + ', not queued.');
  if (task.host && task.host !== actor.host) throw new Error('Task is assigned to host ' + task.host);
  if (task.role && task.role !== actor.role) throw new Error('Task is assigned to role ' + task.role);
  task.assignee = { ...actor, claimedAt: new Date().toISOString(), leaseUntil: leaseUntil(input.leaseSeconds) };
  task.attempts++;
  return transition(ledger, task, 'claimed', { type: 'task-claimed', actor });
}

export function requireOwner(task, input) {
  const actor = actorOf(input);
  if (task.status !== 'claimed' || !sameActor(task.assignee, actor)) throw new Error('Task ' + task.id + ' is not claimed by this actor.');
  if (Date.parse(task.assignee.leaseUntil) <= Date.now()) throw new Error('Task lease expired; claim again.');
  return actor;
}

export function complete(ledger, task, input, verdict = null) {
  const actor = requireOwner(task, input);
  const { status = 'done', reason = '', evidence = [] } = input;
  if (!TERMINAL_TASK_STATUSES.includes(status)) throw new Error('Invalid finish status.');
  if (task.reviewId && !verdict) throw new Error('Use review report for review tasks.');
  const summary = String(input.summary || '').trim();
  if ((status === 'done' || verdict) && (!summary || input.summary === true)) throw new Error('A completed task requires --summary.');
  task.result = { summary, reason: String(reason), evidence: [evidence].flat().map(String),
    actor, finishedAt: new Date().toISOString(), ...(verdict && { verdict }) };
  return transition(ledger, task, status, { type: 'task-finished', actor, verdict });
}
