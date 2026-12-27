import { randomUUID } from 'node:crypto';
import { requireHost } from '../contracts/identity.mjs';
import { comparePriority } from './schema.mjs';
import { loadLedger } from './ledger.mjs';
import { taskById } from './transitions.mjs';
import { claimTask, finishTask, getTask } from './scheduler.mjs';
import { reportReview, reviewGate } from './review-army.mjs';
import { brief, parseResult } from './handoff.mjs';

function select(ledger, { reviewId, taskIds = [] }) {
  if (Boolean(reviewId) === Boolean(taskIds.length)) throw new Error('Select either --tasks or --review.');
  if (reviewId) {
    const review = ledger.reviews.find(item => item.id === reviewId);
    if (!review) throw new Error('Unknown review: ' + reviewId);
    return review.experts.map(slot => taskById(ledger, slot.taskId));
  }
  const tasks = [...new Set(taskIds)].map(id => taskById(ledger, id));
  if (tasks.some(task => task.reviewId)) throw new Error('Use --review for expert tasks.');
  return tasks;
}

function validateAccess(task, write) {
  if (!write) return;
  if (task.reviewId || !task.role || !task.host || !task.allowPaths.length ||
      /^(reviewer|monitor|qa-|prod-tester|captain-ship)/.test(task.role)) {
    throw new Error('Write mode requires a pinned development task with --host, --role and --allow: ' + task.id);
  }
}

// Plan on a snapshot. Even an expired lease is only reclaimed during the real claim.
export function planTeam(cwd, options) {
  const hosts = [...new Set((options.hosts || []).map(requireHost))];
  if (!hosts.length) throw new Error('Specify --hosts explicitly.');
  const ledger = loadLedger(cwd);
  const tasks = select(ledger, options);
  const done = new Set(ledger.tasks.filter(task => task.status === 'done').map(task => task.id));
  const pending = tasks.filter(task => !done.has(task.id)).sort(comparePriority);
  for (const task of pending) {
    const expired = task.assignee && Date.parse(task.assignee.leaseUntil) <= Date.now();
    if (task.status !== 'queued' && !expired) throw new Error(task.id + ' is ' + task.status + '; resolve or requeue first.');
    if (task.host && !hosts.includes(task.host)) throw new Error(task.id + ' requires host ' + task.host);
    validateAccess(task, options.write);
  }
  const waves = [];
  let cursor = 0;
  while (pending.length) {
    const wave = [];
    const used = new Set();
    for (const task of pending) {
      if (!task.dependsOn.every(id => done.has(id))) continue;
      const host = task.host || [...hosts.slice(cursor), ...hosts.slice(0, cursor)].find(item => !used.has(item));
      if (!host || used.has(host)) continue;
      used.add(host);
      cursor = (hosts.indexOf(host) + 1) % hosts.length;
      wave.push({ taskId: task.id, host, role: task.role || 'worker', expertId: task.expertId });
      if (options.write || wave.length === hosts.length) break;
    }
    if (!wave.length) throw new Error('Unresolved dependencies: ' + pending.map(task => task.id).join(', '));
    for (const job of wave) {
      done.add(job.taskId);
      pending.splice(pending.findIndex(task => task.id === job.taskId), 1);
    }
    waves.push(wave);
  }
  return { project: ledger.projectRoot, reviewId: options.reviewId || null, write: !!options.write, waves };
}

async function execute(cwd, job, run, write, timeoutMs) {
  const { taskId, host, role } = job;
  const actor = { host, role, sessionId: randomUUID() };
  const task = claimTask(cwd, { ...actor, taskId, leaseSeconds: Math.ceil(timeoutMs / 1000) + 60 });
  let result;
  try {
    validateAccess(task, write);
    const snapshot = loadLedger(cwd);
    const prompt = brief(snapshot, task, actor, write);
    const raw = await run({ cwd, actor, task, prompt, write, timeoutMs });
    result = parseResult(raw, task);
  } catch (error) {
    const summary = 'Worker error: ' + error.message;
    result = task.reviewId ? { summary, verdict: 'BLOCKED' } : { summary, reason: summary, status: 'failed' };
  }
  if (task.reviewId) {
    reportReview(cwd, { ...actor, ...result, reviewId: task.reviewId, expertId: task.expertId });
  } else {
    finishTask(cwd, { ...actor, ...result, taskId });
  }
  return { ...job, status: getTask(cwd, taskId).status, ...result };
}

export async function runTeam(cwd, options, probe) {
  if (options.execute !== true) throw new Error('Preview with team plan; launching requires --execute.');
  if (process.env.GSTACK_TEAM_TASK) throw new Error('Nested team dispatch is disabled.');
  const seconds = Number(options.timeoutSeconds ?? 600);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 7200) throw new Error('Invalid timeout (1-7200 seconds).');
  const plan = planTeam(cwd, options);
  const runners = new Map();
  // Resolve every needed CLI before claiming anything. Never silently reroute to a different provider.
  for (const host of new Set(plan.waves.flat().map(job => job.host))) {
    const capability = probe(host);
    if (!capability.available || typeof capability.run !== 'function') throw new Error(host + ': ' + capability.reason);
    runners.set(host, capability.run);
  }
  const results = [];
  for (const wave of plan.waves) {
    const settled = await Promise.allSettled(wave.map(job =>
      execute(plan.project, job, runners.get(job.host), plan.write, seconds * 1000)));
    for (const [index, entry] of settled.entries()) {
      results.push(entry.status === 'fulfilled' ? entry.value :
        { ...wave[index], status: 'skipped', reason: entry.reason.message });
    }
  }
  const gate = plan.reviewId ? reviewGate(plan.project, plan.reviewId) : null;
  const ok = results.every(item => item.status === 'done') && (!gate || gate.ok);
  return { ok, results, gate };
}
