import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack staged '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const runtime = path.join(home, '.gemini', 'gstack');
  const plugin = path.join(home, '.gemini', 'config', 'plugins', 'gstack-swarm');
  const state = path.join(home, '.gstack');
  const cwd = path.join(home, 'workspace');
  fs.mkdirSync(cwd);
  fs.mkdirSync(state);
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, GSTACK_ROOT: runtime, GSTACK_PROJECT_ROOT: cwd, GSTACK_STATE_ROOT: state,
    PLUGIN_ROOT: plugin, GSTACK_SKILL_CONTRACTS: 'on', GSTACK_DESTRUCTIVE_GUARD: 'on',
  };

  function run(file, args, status = 0, input, vars) {
    const res = spawnSync(process.execPath, [file, ...args], {
      env: { ...env, ...vars }, cwd, input, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(res.status, status, [file, ...args, res.stdout, res.stderr, res.error].join(' '));
    return res;
  }
  const stage = (op, status) => run(path.join(repo, 'scripts/stage-runtime.mjs'), [op, runtime, plugin], status);
  const cli = (args, status) => run(path.join(runtime, 'bin/gstack-dispatch.mjs'), args, status);
  const hook = (name, input, vars) => JSON.parse(run(path.join(plugin, 'hooks', name + '.mjs'), [],
    0, JSON.stringify(input), vars).stdout);
  function deploy() {
    stage('check');
    stage('copy');
    fs.cpSync(path.join(repo, 'plugin'), plugin, { recursive: true });
  }
  return { stage, cli, hook, deploy, runtime, state, cwd, plugin };
}

test('staged runtime: dispatch both QA aliases and scope explicit locks to the selected host', t => {
  const { deploy, cli, cwd } = fixture(t);
  deploy();
  assert.equal(JSON.parse(cli(['swarm', 'review', 'start']).stdout).tasks.length, 9);
  assert.equal(JSON.parse(cli(['swarm', 'review', 'gate', 'REVIEW-001'], 1).stdout).pending.length, 9);
  cli(['swarm', 'review', 'report', 'REVIEW-001', '--expert', 'testing', '--verdict', 'PASS',
    '--host', 'agy', '--role', 'reviewer-cso', '--session', 'a', '--summary', 'checked']);
  assert.equal(JSON.parse(cli(['swarm', 'status']).stdout).counts.done, 1);
  assert.match(cli(['test-matrix', 'init', '--project', 'demo']).stdout, /QA_MATRIX_INITIALIZED/);
  assert.match(cli(['qa-matrix', 'seal', '--markdown']).stdout, /QA_MATRIX_SEALED/);
  assert.ok(fs.existsSync(path.join(cwd, 'docs/qa/test-plan.md')));
  assert.match(cli(['test-matrix', 'gate', '--env', 'local'], 1).stderr, /GATE_STATUS: FAIL/);
  cli(['swarm-lock', 'set', '--host', 'codex', '--role', 'fe-dev', '--allow', 'client/**']);
  const check = ['swarm-lock', 'check', '--agent-type', 'gstack-fe-dev', '--file', 'server/app.js'];
  assert.equal(JSON.parse(cli([...check, '--host', 'codex'], 1).stdout).allowed, false);
  assert.equal(JSON.parse(cli([...check, '--host', 'claude']).stdout).allowed, true);
  cli(['swarm-lock', 'clear', '--all']);
  assert.match(cli(['swarm-lock', 'list', '--host', 'codex']).stdout, /role-fe-dev/);
  cli(['swarm-lock', 'clear', '--host', 'codex', '--role', 'fe-dev']);
  assert.equal(JSON.parse(cli([...check, '--host', 'codex']).stdout).allowed, true);
  assert.match(cli(['swarm-lock', 'check', '--host', '../../oops'], 2).stderr, /Expected host/);
});

test('staged Antigravity hooks load all dependencies without the checkout or a global installation', t => {
  const { deploy, hook, runtime, state, cwd } = fixture(t);
  deploy();
  const transcriptPath = path.join(cwd, 'transcript.jsonl');
  const context = { cwd, conversationId: 'test', transcriptPath };
  const steps = [
    { type: 'USER_INPUT', content: '<swarm_worker>\n@qa-tester You own this test' },
    { type: 'PLANNER_RESPONSE', content: 'QA_VERDICT: PASS', tool_calls: [
      { name: 'read_file', args: { Path: '/plugins/p/skills/gstack-qa-tester/SKILL.md' } },
    ] },
  ];
  fs.writeFileSync(transcriptPath, steps.map(s => JSON.stringify(s)).join('\n'));
  const write = { ...context, toolCall: { name: 'edit_file', args: { Path: 'src/main.ts' } } };
  assert.equal(hook('pre-tool-write', write, { GSTACK_ROOT: '' }).decision, 'deny');
  const stop = { ...context, terminationReason: 'NO_TOOL_CALL', fullyIdle: true };
  assert.match(hook('stop-gate', stop).reason, /Missing ".gstack\/qa-matrix.json"/);
  assert.deepEqual(hook('stop-gate', stop), {});
  assert.deepEqual(hook('pre-invocation-route', { lastUserInput: '/swarm' }), {});

  // This fixture only emits a protocol response. No user command is executed.
  const script = path.join(runtime, 'careful/bin/check-careful.sh');
  fs.mkdirSync(path.dirname(script), { recursive: true });
  const reply = { hookSpecificOutput: { permissionDecision: 'ask', permissionDecisionReason: 'test guard' } };
  fs.writeFileSync(script, `#!/bin/bash\nprintf '%s\\n' '${JSON.stringify(reply)}'\n`);
  const command = { cwd, toolCall: { args: { CommandLine: 'git reset' } } };
  const result = hook('pre-tool-command', command);
  assert.equal(result.decision, 'ask');
  assert.match(result.reason, /test guard/);
  assert.equal(hook('pre-tool-command', command, { GSTACK_DESTRUCTIVE_GUARD: 'off' }).decision, 'allow');
  fs.writeFileSync(path.join(state, 'freeze-dir.txt'), cwd);
  const outside = { ...write, conversationId: 'other', transcriptPath: '' };
  assert.match(hook('pre-tool-write', outside).reason, /check-freeze.sh missing/);
});

test('preflight protects divergent local enhancements before copying even one file', t => {
  const { runtime, plugin, stage } = fixture(t);
  const lock = path.join(runtime, 'bin/gstack-swarm-lock.mjs');
  const daemon = path.join(plugin, 'hooks/win-browse-daemon.mjs');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, '// team-start');
  assert.match(stage('check', 1).stderr, /Extended GStack installation/);
  stage('copy', 1);
  assert.equal(fs.readFileSync(lock, 'utf8'), '// team-start');
  fs.writeFileSync(lock, '// legacy');
  fs.mkdirSync(path.dirname(daemon), { recursive: true });
  fs.writeFileSync(daemon, '// custom extension');
  stage('check', 1);
  assert.ok(!fs.existsSync(path.join(runtime, 'core')));
});
