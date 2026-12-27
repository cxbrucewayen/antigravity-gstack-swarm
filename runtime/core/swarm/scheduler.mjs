import { normalizeRole } from '../contracts/identity.mjs';
import { appendEvent, loadLedger, transact } from './ledger.mjs';
import { actorOf, comparePriority, ledgerFile, normalizeHost, normalizeStatus, TASK_STATUSES } from './schema.mjs';
import { complete, insert, leaseUntil, requireOwner, take, taskById, transition } from './transitions.mjs';
export { sameActor, actorKey } from './transitions.mjs';

export function dependencyState(ledger, task) {
  const dependencies = task.dependsOn.map(id => taskById(ledger, id));
  if (dependencies.some(item => ['failed', 'blocked', 'cancelled'].includes(item.status))) return 'blocked';
  return dependencies.every(item => item.status === 'done') ? 'ready' : 'waiting';
}

function refresh(ledger) {
  let changed = false;
  for (const task of ledger.tasks) {
    if (task.status === 'claimed' && Date.parse(task.assignee.leaseUntil) <= Date.now()) {
      transition(ledger, task, 'queued', { type: 'lease-expired' });
      changed = true;
    }
    if (task.status === 'queued' && dependencyState(ledger, task) === 'blocked') {
      transition(ledger, task, 'blocked', { type: 'dependency-blocked' });
      changed = true;
    }
  }
  return changed;
}

export function currentLedger(cwd) {
  const ledger = loadLedger(cwd);
  if (!refresh(ledger)) return ledger;
  return transact(cwd, current => { refresh(current); return current; });
}

function ready(ledger, filters = {}) {
  const host = normalizeHost(filters.host);
  const role = normalizeRole(filters.role);
  return ledger.tasks.filter(task => task.status === 'queued' &&
    (!host || !task.host || host === task.host) && (!role || !task.role || role === task.role) &&
    dependencyState(ledger, task) === 'ready').sort(comparePriority);
}

export function readyTasks(cwd, filters) { return ready(currentLedger(cwd), filters); }

export function addTask(cwd, input = {}) {
  return transact(cwd, ledger => {
    const task = insert(ledger, { ...input, reviewId: null, expertId: null });
    refresh(ledger);
    return task;
  });
}

export function getTask(cwd, taskId) { return taskById(currentLedger(cwd), taskId); }

export function listTasks(cwd, filters = {}) {
  const host = normalizeHost(filters.host);
  const status = filters.status && normalizeStatus(filters.status);
  return currentLedger(cwd).tasks.filter(task => (!status || task.status === status) &&
    (!host || !task.host || task.host === host) && (!filters.kind || task.kind === filters.kind)).sort(comparePriority);
}

export function claimTask(cwd, input = {}) {
  const actor = actorOf(input);
  return transact(cwd, ledger => {
    refresh(ledger);
    const task = input.taskId ? taskById(ledger, input.taskId) : ready(ledger, actor)[0];
    if (!task) throw new Error('No ready swarm task is available for this actor.');
    if (dependencyState(ledger, task) !== 'ready') throw new Error('Task is waiting on dependencies.');
    return take(ledger, task, input);
  });
}

export function heartbeatTask(cwd, input) {
  return transact(cwd, ledger => {
    const task = taskById(ledger, input.taskId);
    const actor = requireOwner(task, input);
    task.assignee.leaseUntil = leaseUntil(input.leaseSeconds);
    task.updatedAt = new Date().toISOString();
    appendEvent(ledger, { type: 'task-heartbeat', taskId: task.id, actor });
    return task;
  });
}

export function finishTask(cwd, input) {
  return transact(cwd, ledger => {
    const task = complete(ledger, taskById(ledger, input.taskId), input);
    refresh(ledger);
    return task;
  });
}

export function releaseTask(cwd, input) {
  return transact(cwd, ledger => {
    const task = taskById(ledger, input.taskId);
    return transition(ledger, task, 'queued', { type: 'task-released', actor: requireOwner(task, input) });
  });
}

export function requeueTask(cwd, taskId) {
  return transact(cwd, ledger => {
    const task = taskById(ledger, taskId);
    if (!['failed', 'blocked', 'cancelled'].includes(task.status)) throw new Error('Only failed, blocked or cancelled tasks can be requeued.');
    if (dependencyState(ledger, task) === 'blocked') throw new Error('Resolve blocked dependencies first.');
    task.result = null;
    return transition(ledger, task, 'queued', { type: 'task-requeued' });
  });
}

export function ledgerStatus(cwd) {
  const ledger = currentLedger(cwd);
  const counts = Object.fromEntries(TASK_STATUSES.map(status => [status, 0]));
  for (const task of ledger.tasks) counts[task.status]++;
  return { file: ledgerFile(cwd), revision: ledger.revision, counts, ready: ready(ledger).length,
    tasks: ledger.tasks.length, reviews: ledger.reviews.length };
}
