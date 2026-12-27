import * as fs from 'node:fs';
import * as path from 'node:path';
import { homedir } from 'node:os';
import { normalizeRole, requireHost } from '../contracts/identity.mjs';

export const LEDGER_VERSION = 1;
export const TASK_STATUSES = Object.freeze(['queued', 'claimed', 'done', 'failed', 'blocked', 'cancelled']);
export const TERMINAL_TASK_STATUSES = Object.freeze(['done', 'failed', 'blocked', 'cancelled']);
export const PRIORITIES = Object.freeze(['P0', 'P1', 'P2', 'P3']);
export const REVIEW_STATUSES = Object.freeze(['pending', 'running', 'passed', 'failed']);
export const REVIEW_VERDICTS = Object.freeze(['PASS', 'FINDINGS', 'BLOCKED']);

export const REVIEW_EXPERTS = Object.freeze([
  { id: 'testing', name: 'Testing & Regression', focus: 'test coverage, assertion strength, QA evidence and regression risk' },
  { id: 'maintainability', name: 'Maintainability', focus: 'module boundaries, readability, coupling and future change cost' },
  { id: 'security', name: 'Security & Adversarial', focus: 'trust boundaries, injection, secrets, abuse paths and red-team scenarios' },
  { id: 'performance', name: 'Performance', focus: 'latency, resource usage, concurrency and scalability regressions' },
  { id: 'data-migration', name: 'Data & Migration', focus: 'schema changes, compatibility, rollback and data integrity' },
  { id: 'api-contract', name: 'API Contract', focus: 'interfaces, validation, error semantics and client/server parity' },
  { id: 'design', name: 'Product & Design', focus: 'interaction states, accessibility, responsive behavior and UX regressions' },
  { id: 'simplification', name: 'Simplification', focus: 'unnecessary complexity, duplication, over-abstraction and scope drift' },
  { id: 'state-machines', name: 'State Machines', focus: 'transitions, lifecycle edges, retries, idempotency and race conditions' },
]);

export function projectRoot(cwd = process.cwd()) {
  const explicit = process.env.GSTACK_PROJECT_ROOT;
  if (explicit) return path.resolve(explicit);
  let current = path.resolve(cwd);
  while (true) {
    if (path.basename(current) === '.gstack' || path.basename(current) === '.git') {
      current = path.dirname(current);
    }
    if (current === homedir()) return path.resolve(cwd);
    if (fs.existsSync(path.join(current, '.gstack')) || fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(explicit || cwd);
    current = parent;
  }
}

export function ledgerFile(cwd = process.cwd()) {
  const dir = path.join(projectRoot(cwd), '.gstack');
  const file = path.join(dir, 'swarm-ledger.json');
  for (const target of [dir, file, file + '.lock']) {
    if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Linked swarm ledger path: ' + target);
    }
  }
  return file;
}

export function normalizePriority(value = 'P1') {
  const priority = String(value).toUpperCase();
  if (!PRIORITIES.includes(priority)) throw new TypeError(`Invalid priority: ${value}`);
  return priority;
}

export function normalizeStatus(value) {
  const status = String(value).toLowerCase();
  if (!TASK_STATUSES.includes(status)) throw new TypeError(`Invalid task status: ${value}`);
  return status;
}

export function normalizePathSpec(value) {
  const spec = String(value || '').trim();
  if (!spec) throw new TypeError('Path spec cannot be empty.');
  if (path.win32.isAbsolute(spec) || spec.includes(':') || spec.includes('\0')) {
    throw new TypeError(`Path spec must stay inside the project: ${spec}`);
  }
  const segments = spec.replace(/\\/g, '/').split('/');
  if (segments.includes('..')) throw new TypeError(`Path spec cannot escape the project: ${spec}`);
  return spec;
}

export function normalizeHost(value, { optional = true } = {}) {
  if (value == null || value === '' || value === 'any' || value === 'shared') return optional ? null : requireHost(value);
  return requireHost(String(value).toLowerCase());
}

export function actorOf(input = {}) {
  const host = normalizeHost(input.host);
  const role = input.role == null || input.role === '' ? null : normalizeRole(input.role);
  const sessionId = input.sessionId == null || input.sessionId === '' ? null : String(input.sessionId);
  const agentId = input.agentId == null || input.agentId === '' ? null : String(input.agentId);
  if (!host || !role || !sessionId?.trim() || input.sessionId === true) throw new TypeError('Actor requires --host, --role and --session.');
  return { host, role, sessionId, agentId };
}

export function emptyLedger(cwd = process.cwd()) {
  const root = projectRoot(cwd);
  const now = new Date().toISOString();
  return {
    schemaVersion: LEDGER_VERSION,
    projectRoot: root,
    createdAt: now,
    updatedAt: now,
    revision: 0,
    nextTaskNumber: 1,
    nextReviewNumber: 1,
    tasks: [],
    reviews: [],
    events: [],
  };
}

export function validateLedger(ledger, cwd = process.cwd()) {
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) throw new Error('Swarm ledger must be an object.');
  if (ledger.schemaVersion !== LEDGER_VERSION) throw new Error(`Unsupported swarm ledger schema: ${ledger.schemaVersion}`);
  if (!Array.isArray(ledger.tasks) || !Array.isArray(ledger.reviews) || !Array.isArray(ledger.events)) {
    throw new Error('Swarm ledger requires tasks, reviews and events arrays.');
  }
  for (const key of ['revision', 'nextTaskNumber', 'nextReviewNumber']) {
    if (!Number.isSafeInteger(ledger[key]) || ledger[key] < (key === 'revision' ? 0 : 1)) throw new Error('Invalid ledger ' + key);
  }
  const ids = new Map();
  for (const task of ledger.tasks) {
    if (!task || typeof task !== 'object' || typeof task.id !== 'string' || ids.has(task.id)) {
      throw new Error('Swarm ledger contains an invalid or duplicate task id.');
    }
    ids.set(task.id, task);
    if (!TASK_STATUSES.includes(task.status) || !PRIORITIES.includes(task.priority)) throw new Error('Invalid task status or priority.');
    if ((task.status === 'claimed') !== Boolean(task.assignee)) throw new Error('Invalid claimant state.');
    if (task.assignee) {
      const owner = actorOf(task.assignee);
      if (!Number.isFinite(Date.parse(task.assignee.leaseUntil)) || (task.host && task.host !== owner.host) ||
          (task.role && task.role !== owner.role)) throw new Error('Invalid task lease or actor.');
    }
    if (!Array.isArray(task.allowPaths) || !Array.isArray(task.denyPaths)) throw new Error('Invalid task path scope.');
    if (task.status === 'done' && (!task.result?.summary || !Array.isArray(task.result.evidence))) throw new Error('Invalid task result.');
    if (!Array.isArray(task.dependsOn)) throw new Error(`Task ${task.id} dependsOn must be an array.`);
    for (const dependency of task.dependsOn) if (typeof dependency !== 'string') throw new Error(`Task ${task.id} has an invalid dependency.`);
    if (task.host != null) normalizeHost(task.host);
    if (task.role != null) normalizeRole(task.role);
    for (const spec of [...(task.allowPaths || []), ...(task.denyPaths || [])]) normalizePathSpec(spec);
  }
  for (const task of ledger.tasks) {
    for (const dependency of task.dependsOn) if (!ids.has(dependency)) throw new Error(`Task ${task.id} depends on missing task ${dependency}.`);
  }
  const visiting = new Set();
  const visited = new Set();
  const visit = id => {
    if (visiting.has(id)) throw new Error(`Swarm task dependency cycle detected at ${id}.`);
    if (visited.has(id)) return;
    visiting.add(id);
    const task = ids.get(id);
    for (const dependency of task.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const task of ledger.tasks) visit(task.id);
  const reviewIds = new Set();
  for (const review of ledger.reviews) {
    if (!review || typeof review.id !== 'string' || reviewIds.has(review.id)) throw new Error('Swarm ledger contains an invalid or duplicate review id.');
    reviewIds.add(review.id);
    if (!Array.isArray(review.experts) || review.experts.length !== REVIEW_EXPERTS.length) {
      throw new Error(`Review ${review.id} must contain exactly ${REVIEW_EXPERTS.length} experts.`);
    }
    if (!REVIEW_STATUSES.includes(review.status)) throw new Error(`Review ${review.id} has an invalid status.`);
    const expertIds = new Set();
    for (const expert of review.experts) {
      if (!REVIEW_EXPERTS.some(definition => definition.id === expert.id) || expertIds.has(expert.id)) {
        throw new Error(`Review ${review.id} contains an invalid or duplicate expert.`);
      }
      expertIds.add(expert.id);
      if (!['pending', 'queued', 'claimed', 'passed', 'findings', 'blocked'].includes(expert.status)) {
        throw new Error(`Review ${review.id} expert ${expert.id} has an invalid status.`);
      }
      if (expert.verdict != null && !REVIEW_VERDICTS.includes(expert.verdict)) {
        throw new Error(`Review ${review.id} expert ${expert.id} has an invalid verdict.`);
      }
      const task = ids.get(expert.taskId);
      if (!task || task.kind !== 'review' || task.reviewId !== review.id || task.expertId !== expert.id) {
        throw new Error('Invalid expert task binding.');
      }
      const expected = { PASS: 'passed', FINDINGS: 'findings', BLOCKED: 'blocked' }[expert.verdict] || task.status;
      if (expected !== expert.status || (expert.verdict && task.result?.verdict !== expert.verdict) ||
          (expert.verdict === 'PASS' && task.status !== 'done')) throw new Error('Inconsistent review result.');
    }
  }
  const root = projectRoot(cwd);
  if (!ledger.projectRoot || path.relative(ledger.projectRoot, root)) throw new Error('Swarm ledger belongs to a different project root.');
  return ledger;
}

export function comparePriority(a, b) {
  return PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) ||
    String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id));
}
