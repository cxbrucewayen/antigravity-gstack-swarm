import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { HOSTS, swarm } from '../runtime/core/index.mjs';

const entry = fileURLToPath(new URL('../runtime/bin/gstack-dispatch.mjs', import.meta.url));
const core = new URL('../runtime/core/index.mjs', import.meta.url).href;

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack mixed team '));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, '.git'));
  const env = { ...process.env, GSTACK_PROJECT_ROOT: cwd, GSTACK_ROOT: '', GSTACK_SWARM_BIN: '',
    GSTACK_STATE_ROOT: path.join(cwd, 'state'), GSTACK_TEAM_TASK: '' };
  for (const host of HOSTS) {
    const file = path.join(cwd, host + ' fixture.mjs');
    env['GSTACK_' + host.toUpperCase() + '_CLI'] = file;
    fs.writeFileSync(file, `
      import { checkOwnership } from ${JSON.stringify(core)};
      import assert from 'node:assert/strict';
      const host = ${JSON.stringify(host)};
      const args = process.argv.slice(2);
      if (args.includes('--help')) {
        console.log('--sandbox read-only workspace-write --print --permission-mode --output-format --mode');
        process.exit(0);
      }
      assert.ok(args.includes(host === 'codex' ? 'exec' : '--print'));
      assert.ok(!args.some(item => item.includes('dangerously') || item.includes('PRIVATE_TASK')));
      const write = process.env.GSTACK_TEAM_ACCESS === 'write';
      if (host === 'codex') assert.ok(args.includes(write ? 'workspace-write' : 'read-only'));
      else if (!write) assert.ok(args.includes('plan'));
      const mayEdit = filePath => checkOwnership({ host, sessionId: 'native-id', filePath }).allowed;
      assert.equal(mayEdit('src/change.ts'), write);
      assert.equal(mayEdit('other/change.ts'), false);
      let raw = '';
      for await (const chunk of process.stdin) raw += chunk;
      const task = JSON.parse(raw.trim().split('\\n').at(-1));
      assert.equal(task.taskId, process.env.GSTACK_TEAM_TASK);
      if (task.title === 'hang') await new Promise(resolve => setTimeout(resolve, 60000));
      if (task.title === 'exit') { console.error('PRIVATE_TASK'); process.exit(3); }
      if (task.title === 'bad') { console.log('bad'); process.exit(0); }
      const evidence = ['tests/' + host + '.log'];
      const summary = host + ':' + task.inputs.map(item => item.summary).join(',');
      const result = { taskId: task.taskId, summary, evidence };
      if (task.reviewId) {
        assert.equal(task.base, 'main');
        assert.equal(task.head, 'HEAD');
        result.expertId = task.expertId;
        result.verdict = 'PASS';
        if (task.expertId === process.env.WRONG_EXPERT) result.expertId = 'unknown';
        if (task.expertId === process.env.NO_EVIDENCE) result.evidence = [];
        if (task.expertId === process.env.FINDINGS) result.verdict = 'FINDINGS';
      } else result.status = 'done';
      console.log(JSON.stringify(result));
    `);
  }
  function run(args, code = 0, extra = {}) {
    const result = spawnSync(process.execPath, [entry, 'swarm', 'team', ...args], {
      env: { ...env, ...extra }, cwd, encoding: 'utf8', timeout: 60000,
    });
    assert.equal(result.status, code, [result.error, result.stderr, result.stdout].join('\n'));
    return code === 2 ? result.stderr : JSON.parse(result.stdout);
  }
  return { cwd, run };
}

test('team doctor, nonmutating plan, explicit execution and cross-host dependency handoff', t => {
  const { cwd, run } = fixture(t);
  assert.deepEqual(run(['doctor']).map(item => item.host), HOSTS);
  const a = swarm.addTask(cwd, { title: 'PRIVATE_TASK $(never) ; &', host: 'codex' });
  const b = swarm.addTask(cwd, { title: 'verify', host: 'claude', dependsOn: [a.id] });
  const c = swarm.addTask(cwd, { title: 'inspect', host: 'agy', dependsOn: [b.id] });
  const untouched = swarm.addTask(cwd, { title: 'unrelated' });
  const flags = ['--hosts', HOSTS.join(','), '--tasks', [a.id, b.id, c.id].join(',')];
  const revision = swarm.ledgerStatus(cwd).revision;
  assert.deepEqual(run(['plan', ...flags]).waves.map(wave => wave[0].host), ['codex', 'claude', 'agy']);
  assert.match(run(['run', ...flags], 2), /--execute/);
  assert.match(run(['run', '--execute', ...flags], 2, { GSTACK_AGY_CLI: path.join(cwd, 'missing') }), /not found/);
  assert.equal(swarm.ledgerStatus(cwd).revision, revision);
  const result = run(['run', '--execute', ...flags]);
  assert.equal(result.ok, true);
  assert.equal(swarm.getTask(cwd, c.id).result.summary, 'agy:claude:codex:');
  assert.equal(swarm.getTask(cwd, untouched.id).status, 'queued');
  assert.equal(new Set(swarm.listTasks(cwd, { status: 'done' }).map(task => task.result.actor.sessionId)).size, 3);
});

test('three CLI workers share nine expert results; invalid identity and missing evidence block until requeue', t => {
  const { cwd, run } = fixture(t);
  const review = swarm.startReview(cwd, { title: 'review', base: 'main', head: 'HEAD' });
  const flags = ['--hosts', HOSTS.join(','), '--review', review.id];
  const plan = run(['plan', ...flags]);
  assert.deepEqual(plan.waves.map(wave => wave.map(job => job.host)), [HOSTS, HOSTS, HOSTS]);
  assert.match(run(['run', ...flags, '--execute', '--write'], 2), /Write mode/);
  const failed = run(['run', ...flags, '--execute'], 1, { WRONG_EXPERT: 'testing', NO_EVIDENCE: 'security', FINDINGS: 'design' });
  assert.deepEqual(failed.gate.blocked, ['testing', 'security']);
  assert.deepEqual(failed.gate.findings, ['design']);
  assert.equal(failed.results.length, 9);
  for (const task of swarm.listTasks(cwd)) if (task.status !== 'done') swarm.requeueTask(cwd, task.id);
  const pass = run(['run', ...flags, '--execute']);
  assert.equal(pass.results.length, 3);
  assert.equal(pass.gate.ok, true);
  assert.equal(swarm.getReview(cwd, review.id).status, 'passed');
  assert.deepEqual(new Set(swarm.listTasks(cwd).map(task => task.result.actor.host)), new Set(HOSTS));
});

test('timeouts, invalid JSON and failed CLI exits fail tasks without leaking output or releasing dependent work', t => {
  const { cwd, run } = fixture(t);
  const ids = ['hang', 'bad', 'exit'].map(title => swarm.addTask(cwd, { title }).id);
  const dep = swarm.addTask(cwd, { title: 'after', dependsOn: ids });
  const result = run(['run', '--hosts', HOSTS.join(','), '--tasks', [...ids, dep.id].join(','), '--execute', '--timeout', '6'], 1);
  assert.deepEqual(result.results.map(item => item.status), ['failed', 'failed', 'failed', 'skipped']);
  assert.match(result.results[0].reason, /timeout/);
  assert.match(result.results[1].reason, /JSON/);
  assert.match(result.results[2].reason, /exit 3/);
  assert.doesNotMatch(JSON.stringify(swarm.loadLedger(cwd)), /PRIVATE_TASK/);
  assert.equal(swarm.getTask(cwd, dep.id).status, 'blocked');
  assert.equal(swarm.ledgerStatus(cwd).counts.claimed, 0);
});

test('explicit write jobs are scoped to live task paths and serialized; missing scopes never launch', t => {
  const { cwd, run } = fixture(t);
  const tasks = HOSTS.map(host => swarm.addTask(cwd, { title: 'build', host, role: 'be-dev', allowPaths: ['src/**'] }));
  const flags = ['--hosts', HOSTS.join(','), '--tasks', tasks.map(task => task.id).join(','), '--write'];
  assert.equal(run(['plan', ...flags]).waves.length, 3);
  assert.equal(run(['run', '--execute', ...flags]).ok, true);
  const loose = swarm.addTask(cwd, { title: 'no scope', host: 'codex', role: 'be-dev' });
  assert.throws(() => swarm.planTeam(cwd, { hosts: ['codex'], taskIds: [loose.id], write: true }), /--allow/);
  assert.throws(() => swarm.planTeam(cwd, { hosts: ['agy'], taskIds: [loose.id] }), /requires host codex/);
});
