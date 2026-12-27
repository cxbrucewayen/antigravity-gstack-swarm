import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import {
  HOSTS, checkWrite, checkOwnership, completionReason, lockStore, qa, roleFromAgentType,
  roleKey, routeOnce, switchEnabled,
} from '../runtime/core/index.mjs';
import * as legacyLock from '../runtime/bin/gstack-swarm-lock.mjs';
import * as legacyQA from '../runtime/bin/gstack-test-matrix.mjs';

function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-core-'));
  const cwd = path.join(root, 'project');
  const state = path.join(root, 'state');
  fs.mkdirSync(state);
  fs.mkdirSync(cwd);
  const env = {
    GSTACK_STATE_ROOT: state, GSTACK_ROOT: path.join(root, 'no-upstream'),
    GSTACK_SKILL_ROUTING: 'on', GSTACK_SKILL_CONTRACTS: 'on',
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { cwd, state };
}

test('host contract and v1 CLI modules are importable without executing commands', () => {
  assert.deepEqual(HOSTS, ['agy', 'codex', 'claude']);
  assert.equal(roleFromAgentType('gstack-QA-tester-1'), 'qa-tester-1');
  assert.equal(roleFromAgentType('general-purpose'), null);
  assert.equal(roleFromAgentType('gstack-../project'), null);
  assert.equal(legacyLock.baseShardRole('be-dev-2'), 'be-dev');
  assert.equal(legacyQA.evaluateMatrixGate, qa.evaluateMatrixGate);
  assert.equal(legacyQA.computeDesignHash, qa.computeDesignHash);
  assert.throws(() => lockStore('../elsewhere'), /Expected host/);
  assert.throws(() => checkOwnership({ host: 'unknown', filePath: 'x' }), /Expected host/);
});

test('the v1.1.0 starter matrix still seals with the same design hash', () => {
  const matrix = qa.starterMatrix({ project: 'legacy' });
  assert.ok(qa.sealMatrix(matrix).ok);
  assert.equal(matrix.designHash, 'b119e1409867982d89db2cbd3c97ef328f333e9f61c15688d0b08a4b9a530d81');
  assert.ok(legacyQA.verifySealedIntegrity(matrix).ok);
  assert.match(legacyQA.renderMarkdownPlan(matrix), /legacy/);
});

for (const host of ['agy', 'codex', 'claude']) {
  test(`${host}: normalized role permissions, project shards and ledger guard`, t => {
    const { cwd } = sandbox(t);
    const context = { cwd, sessionId: 'worker', host };
    const write = (role, filePath) => checkWrite({ ...context, role, filePath }).decision;
    assert.equal(write('pm-ceo', 'docs/spec.md'), 'allow');
    assert.equal(write('pm-ceo', 'src/index.ts'), 'deny');
    assert.equal(write('test-designer', 'docs/qa/plan.md'), 'allow');
    assert.equal(write('test-designer', '.gstack/qa-matrix.json'), 'allow');
    assert.equal(write('test-designer', 'tests/logic.ts'), 'deny');
    assert.equal(write('@QA-tester-1', 'src/index.ts'), 'deny');
    assert.equal(write('prod-tester', 'tests/check.spec.ts'), 'allow');
    assert.equal(write(null, 'src/index.ts'), 'allow');
    fs.mkdirSync(path.join(cwd, '.gstack'));
    const table = path.join(cwd, '.gstack', 'swarm-ownership.json');
    fs.writeFileSync(table, JSON.stringify({
      '@fe-dev': { allow: ['src/client/**'], deny: ['src/client/private/**'] },
      'qa-tester': { allow: ['**'] },
    }));
    assert.equal(write('fe-dev-2', 'src/client/main.ts'), 'allow');
    assert.equal(write('fe-dev-2', 'src/client/private/nested.ts'), 'deny');
    assert.equal(write('fe-dev-2', 'server/main.ts'), 'deny');
    assert.equal(write('qa-tester', '.gstack/qa-matrix.json'), 'deny');
    const ledger = checkWrite({
      ...context, role: 'qa-tester', filePath: '.gstack/qa-matrix.json', scratchRoots: [path.join(cwd, '.gstack')],
    });
    assert.match(ledger.reason, /Tamper Guard/);
    lockStore(host).save({ id: 'worker', cwd, allow: ['**'] });
    assert.equal(write('prod-tester-1', '.gstack/qa-matrix.json'), 'deny');
    lockStore(host).clear('worker');
    fs.writeFileSync(table, '{');
    assert.equal(write('fe-dev', 'src/client/main.ts'), 'deny');
  });

  test(`${host}: completion requires sealed QA evidence for the correct deployment`, t => {
    const { cwd } = sandbox(t);
    const file = qa.defaultMatrixPath(cwd);
    const matrix = qa.starterMatrix({ project: 'shop' });
    const turn = { cwd, host, sessionId: 'same', skill: 'gstack-qa-tester', lastText: 'QA_VERDICT: PASS' };
    const reason = (turnId, role = 'qa-tester', extra = {}) => completionReason({ ...turn, turnId, role, ...extra });
    assert.match(reason(0, 'test-designer', { skill: 'gstack-test-designer' }), /does not exist/);
    assert.equal(qa.sealMatrix(matrix).ok, true);
    qa.saveMatrix(file, matrix);
    assert.equal(reason(1, 'test-designer', { skill: 'gstack-test-designer' }), '');
    assert.match(reason(2), /UNTESTED/);
    assert.equal(reason(2), '');
    assert.match(reason(3, 'qa-tester', { lastText: 'QA_VERDICT: FAIL' }), /0 failed/);
    qa.recordResults(matrix, 'local', [{ id: 'TC-001', status: 'FAIL', actual: 'empty text' }]);
    qa.saveMatrix(file, matrix);
    assert.equal(reason(4, 'qa-tester', { lastText: 'QA_VERDICT: FAIL' }), '');
    const passed = matrix.cases.map(({ id }) => ({ id, status: 'PASS', evidence: id + '.png' }));
    qa.recordResults(matrix, 'local', passed);
    qa.saveMatrix(file, matrix);
    assert.equal(reason(5), '');
    assert.match(reason(6, 'prod-tester-1'), /server/);
    qa.startEnvironment(matrix, 'server', { url: 'https://shop.example.org', deployId: 'v1' });
    qa.recordResults(matrix, 'server', passed);
    qa.saveMatrix(file, matrix);
    assert.equal(reason(7, 'prod-tester'), '');
    qa.startEnvironment(matrix, 'server', { url: 'https://shop.example.org', deployId: 'v2' });
    qa.saveMatrix(file, matrix);
    assert.match(reason(8, 'prod-tester'), /4\/4 UNTESTED/);
    assert.equal(reason(9), '');
    matrix.cases[0].title = 'Changed';
    qa.saveMatrix(file, matrix);
    assert.match(reason(10), /MATRIX_TAMPERED/);
    assert.equal(qa.sealMatrix(matrix).ok, true);
    assert.equal(qa.summarizeEnv(matrix, 'local').counts.pass, 3);
  });
}

test('same session ID, role and cleanup operations are scoped to one host; v1 paths still work', t => {
  const { cwd, state } = sandbox(t);
  const probe = (host, role = 'fe-dev') => checkOwnership({ host, role, sessionId: 's', cwd, filePath: 'other.txt' });
  const agy = lockStore('agy');
  const codex = lockStore('codex');
  const claude = lockStore('claude');
  agy.freeze('s', path.join(cwd, 'legacy'));
  assert.ok(fs.existsSync(path.join(state, 'freeze-sessions', 's.txt')));
  assert.equal(probe('agy').allowed, false);
  assert.equal(probe('codex').allowed, true);
  codex.save({ id: 's', cwd, allow: ['src/**'] });
  claude.freeze(roleKey('fe-dev'), path.join(cwd, 'src/ui'));
  agy.clearAll();
  agy.unfreezeAll();
  assert.equal(probe('agy').allowed, true);
  assert.equal(probe('codex').allowed, false);
  assert.equal(probe('claude').allowed, false);
  assert.equal(probe('claude', 'be-dev').allowed, true);
  claude.unfreeze(roleKey('fe-dev'));
  codex.clear('s');
  assert.equal(probe('codex').allowed, true);
  assert.equal(probe('claude').allowed, true);
});

test('one routing and completion record per host; no cross-agent prompts or double reminders', t => {
  const { cwd, state } = sandbox(t);
  const skillFile = path.join(cwd, 'SKILL.md');
  fs.writeFileSync(skillFile, 'test skill');
  let calls = 0;
  const resolve = () => { calls++; return { route: { skill: '/review', trigger: 'review' } }; };
  for (const host of HOSTS) {
    const input = { host, sessionId: 'reused-id', prompt: 'review changes', skillMdFor: () => skillFile };
    for (const prompt of ['/swarm', '$gstack-review', '<agent-message>', '<teammate-message>', '<SYSTEM_MESSAGE>']) {
      assert.equal(routeOnce({ ...input, prompt }, resolve), null);
    }
    assert.equal(routeOnce(input, resolve).skill, 'gstack-review');
    assert.equal(routeOnce(input, resolve), null);
    const turn = { host, sessionId: 'reused-id', skill: 'gstack-review', turnId: 0, lastText: 'done' };
    assert.equal(completionReason({ ...turn, lastText: 'Continue?' }), '');
    assert.equal(completionReason({ ...turn, lastText: '[escalate]' }), '');
    assert.match(completionReason(turn), /SKILL_CONTRACT_UNMET/);
    assert.equal(completionReason(turn), '');
    assert.equal(completionReason({ ...turn, turnId: 1, lastText: 'NO FINDINGS' }), '');
  }
  assert.equal(calls, 3);
  assert.ok(fs.existsSync(path.join(state, 'skill-contracts', 'agy-reused-id.json')));
  assert.ok(fs.existsSync(path.join(state, 'hooks', 'agy-routed-turns.json')));
  fs.writeFileSync(path.join(state, 'config.yaml'), 'skill_routing: off\n');
  assert.equal(switchEnabled('skill_routing'), true);
  delete process.env.GSTACK_SKILL_ROUTING;
  assert.equal(switchEnabled('skill_routing'), false);
});

test('a rejected batch leaves earlier results unchanged in memory', () => {
  const matrix = qa.starterMatrix({ project: 'demo' });
  qa.sealMatrix(matrix);
  assert.throws(() => qa.recordResults(matrix, 'local', [
    { id: 'TC-001', status: 'PASS', evidence: 'one' },
    { id: 'TC-002', status: 'PASS' },
  ]), /evidence/);
  assert.equal(qa.summarizeEnv(matrix, 'local').counts.untested, 4);
  assert.throws(() => qa.recordResults(matrix, 'both', []), /Specify/);
});
