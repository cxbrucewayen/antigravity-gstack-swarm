import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  ensureLedger, heartbeatTask, requeueTask, releaseTask, addTask, claimTask, finishTask, getTask, ledgerFile, ledgerStatus, listTasks, materializeReviewTasks,
  readyTasks, reportReview, reviewGate, startReview, writeLedger,
} from '../runtime/core/swarm/index.mjs';
import { loadLedger } from '../runtime/core/swarm/ledger.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-swarm-'));
  const cwd = path.join(root, 'project');
  fs.mkdirSync(path.join(cwd, '.gstack'), { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return cwd;
}

test('shared ledger initializes under the project root and rejects illegal task state', t => {
  const cwd = fixture(t);
  assert.equal(ledgerStatus(cwd).tasks, 0);
  assert.equal(fs.existsSync(ledgerFile(cwd)), false);
  ensureLedger(cwd);
  assert.equal(fs.existsSync(ledgerFile(cwd)), true);
  assert.throws(() => addTask(cwd, { title: 'escape', allowPaths: ['../outside/**'] }), /escape the project/);
  assert.throws(() => addTask(cwd, { title: 'empty path', denyPaths: [''] }), /cannot be empty/);
  const first = addTask(cwd, { title: 'first', dependsOn: [] });
  const invalid = loadLedger(cwd);
  invalid.tasks[0].status = 'unknown';
  assert.throws(() => writeLedger(cwd, invalid), /Invalid task status/);
  invalid.tasks[0].status = 'queued';
  invalid.tasks[0].dependsOn = [first.id];
  assert.throws(() => writeLedger(cwd, invalid), /cycle/);
  assert.throws(() => addTask(cwd, { title: 'cycle', dependsOn: [first.id], id: 'TASK-001' }), /already exists/);
});

test('dependencies, priority ordering and exact claimant identity are enforced', t => {
  const cwd = fixture(t);
  const low = addTask(cwd, { title: 'low', priority: 'P2', host: 'codex', role: 'be-dev' });
  const high = addTask(cwd, { title: 'high', priority: 'P0', host: 'codex', role: 'be-dev' });
  const downstream = addTask(cwd, { title: 'downstream', priority: 'P0', dependsOn: [high.id] });
  assert.deepEqual(readyTasks(cwd).map(task => task.id), [high.id, low.id]);

  claimTask(cwd, { taskId: high.id, host: 'codex', role: 'be-dev', sessionId: 'S1' });
  assert.throws(() => finishTask(cwd, {
    taskId: high.id, status: 'done', summary: 'spoof', host: 'codex', role: 'be-dev', sessionId: 'S2',
  }), /not claimed by this actor/);
  finishTask(cwd, { taskId: high.id, status: 'done', summary: 'complete', host: 'codex', role: 'be-dev', sessionId: 'S1' });
  assert.ok(readyTasks(cwd).some(task => task.id === downstream.id));
});

test('expired leases are returned to the queue and persisted', t => {
  const cwd = fixture(t);
  const task = addTask(cwd, { title: 'lease' });
  claimTask(cwd, { taskId: task.id, host: 'claude', role: 'be-dev', sessionId: 'lease-1' });
  const ledger = loadLedger(cwd);
  ledger.tasks[0].assignee.leaseUntil = new Date(Date.now() - 1000).toISOString();
  writeLedger(cwd, ledger);
  const actor = { taskId: task.id, host: 'claude', role: 'be-dev', sessionId: 'lease-1' };
  for (const operation of [releaseTask, heartbeatTask, finishTask]) assert.throws(() => operation(cwd, actor), /expired/);
  assert.equal(listTasks(cwd, { status: 'queued' })[0].id, task.id);
  assert.equal(getTask(cwd, task.id).status, 'queued');
  assert.equal(getTask(cwd, task.id).assignee, null);
});

test('nine experts materialize, gate failures are explicit, and all PASS opens the gate', t => {
  const cwd = fixture(t);
  const review = startReview(cwd, { title: 'release review' });
  const materialized = materializeReviewTasks(cwd, review.id);
  assert.equal(materialized.tasks.length, 9);
  assert.equal(materialized.review.experts.length, 9);
  assert.equal(reviewGate(cwd, review.id).ok, false);
  assert.match(reviewGate(cwd, review.id).reason, /expert\(s\) pending/);

  reportReview(cwd, {
    reviewId: review.id, expertId: 'security', verdict: 'FINDINGS', summary: 'one finding',
    host: 'codex', role: 'reviewer-cso', sessionId: 'security-1',
  });
  const findingsGate = reviewGate(cwd, review.id);
  assert.equal(findingsGate.ok, false);
  assert.match(findingsGate.reason, /reported findings/);

  for (const expert of materialized.review.experts) {
    if (expert.id === 'security') continue;
    reportReview(cwd, {
      reviewId: review.id, expertId: expert.id, verdict: 'PASS', summary: 'pass',
      host: 'codex', role: 'reviewer-cso', sessionId: `session-${expert.id}`,
    });
  }
  const stillBlocked = reviewGate(cwd, review.id);
  assert.equal(stillBlocked.ok, false);
  assert.match(stillBlocked.reason, /reported findings/);

  // The finding is a review result; the task may be requeued and reported again after remediation.
  const security = materialized.review.experts.find(expert => expert.id === 'security');
  assert.equal(getTask(cwd, security.taskId).status, 'failed');
  requeueTask(cwd, security.taskId);
  const actor = { host: 'claude', role: 'reviewer-cso', sessionId: 'second', taskId: security.taskId };
  claimTask(cwd, actor);
  const report = { ...actor, reviewId: review.id, expertId: 'security', verdict: 'BLOCKED', summary: 'missing evidence' };
  assert.throws(() => reportReview(cwd, { ...report, host: 'agy' }), /not claimed/);
  assert.throws(() => finishTask(cwd, report), /review report/);
  reportReview(cwd, report);
  assert.deepEqual(reviewGate(cwd, review.id).blocked, ['security']);
  requeueTask(cwd, security.taskId);
  reportReview(cwd, {
    reviewId: review.id, expertId: 'security', verdict: 'PASS', summary: 'fixed',
    host: 'codex', role: 'reviewer-cso', sessionId: 'security-2',
  });
  assert.equal(reviewGate(cwd, review.id).ok, true);
});

test('three hosts share dependency results; role, host and session constrain claims and writes', async t => {
  const cwd = fixture(t);
  const { checkOwnership } = await import('../runtime/core/index.mjs');
  const a = addTask(cwd, { title: 'build', role: 'be-dev', host: 'agy', allowPaths: ['src/**'], denyPaths: ['src/private/**'] });
  const b = addTask(cwd, { title: 'test', dependsOn: [a.id] });
  const actor = { taskId: a.id, role: 'be-dev', sessionId: 'shared', host: 'agy' };
  for (const bad of [{ role: null }, { role: 'fe-dev' }, { host: 'claude' }, { sessionId: null }]) {
    assert.throws(() => claimTask(cwd, { ...actor, ...bad }));
  }
  claimTask(cwd, actor);
  heartbeatTask(cwd, actor);
  for (const host of ['agy', 'codex', 'claude']) {
    const canEdit = filePath => checkOwnership({ ...actor, cwd, host, filePath }).allowed;
    assert.equal(canEdit('src/index.ts'), true);
    assert.equal(canEdit('src/private/key.ts'), host !== 'agy');
    assert.equal(canEdit('.gstack/swarm-ledger.json'), false);
  }
  finishTask(cwd, { ...actor, status: 'failed', reason: 'broken' });
  assert.equal(getTask(cwd, b.id).status, 'blocked');
  requeueTask(cwd, a.id);
  claimTask(cwd, actor);
  finishTask(cwd, { ...actor, summary: 'rebuilt' });
  requeueTask(cwd, b.id);
  for (const host of ['codex', 'claude']) {
    const tester = { ...actor, host, taskId: b.id };
    claimTask(cwd, tester);
    releaseTask(cwd, tester);
  }
});

test('concurrent writers preserve valid JSON and every task', async t => {
  const cwd = fixture(t);
  const repoUrl = pathToFileURL(path.resolve('runtime/core/swarm/index.mjs')).href;
  const script = path.join(cwd, 'writer.mjs');
  fs.writeFileSync(script, `import { addTask } from ${JSON.stringify(repoUrl)}; addTask(process.argv[2], { title: process.argv[3], priority: 'P1' });\n`);
  const run = title => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, cwd, title], { cwd, stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`writer exited ${code}`)));
  });
  await Promise.all(Array.from({ length: 8 }, (_, index) => run(`parallel-${index}`)));
  const ledger = loadLedger(cwd);
  assert.equal(ledger.tasks.length, 8);
  assert.equal(new Set(ledger.tasks.map(task => task.id)).size, 8);
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(ledgerFile(cwd), 'utf8')));
});
