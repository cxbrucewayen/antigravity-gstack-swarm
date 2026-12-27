import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack native hooks '));
  const state = path.join(root, 'state');
  const cwd = path.join(root, 'project');
  fs.mkdirSync(state); fs.mkdirSync(cwd);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function hook(host, event, payload, status = 0, raw = false) {
    const result = spawnSync(process.execPath, [path.join(repo, 'runtime/hooks/native-hook.mjs'), '--host', host, '--event', event], {
      cwd, env: { ...process.env, GSTACK_STATE_ROOT: state, GSTACK_ROOT: path.join(root, 'upstream') },
      input: raw ? payload : JSON.stringify(payload), encoding: 'utf8', timeout: 10000,
    });
    assert.equal(result.status, status, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  }
  return { hook, cwd, state };
}

test('native PreToolUse converts Codex and Claude write payloads into the shared ownership decision', t => {
  const { hook } = fixture(t);
  for (const host of ['codex', 'claude']) {
    const payload = { session_id: 'qa-1', cwd: process.cwd(), agent_type: 'gstack-qa-tester',
      tool_name: 'Write', tool_input: { file_path: 'src/main.ts' } };
    const result = hook(host, 'PreToolUse', payload);
    assert.equal(result.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(result.hookSpecificOutput.permissionDecisionReason, /Verifier Guard/);
  }
});

test('native PermissionRequest uses each host permission protocol for protected writes', t => {
  const { hook } = fixture(t);
  for (const host of ['codex', 'claude']) {
    const result = hook(host, 'PermissionRequest', {
      session_id: 'qa-permission', agent_type: 'gstack-qa-tester', tool_name: 'Write',
      tool_input: { file_path: 'src/main.ts' },
    });
    assert.equal(result.hookSpecificOutput.hookEventName, 'PermissionRequest');
    assert.equal(result.hookSpecificOutput.decision.behavior, 'deny');
    assert.match(result.hookSpecificOutput.decision.message, /Verifier Guard/);
  }
});

test('native apply_patch payload checks every declared file and never silently bypasses ownership', t => {
  const { hook } = fixture(t);
  const result = hook('codex', 'PreToolUse', {
    session_id: 'qa-2', agent_type: 'gstack-qa-tester', tool_name: 'apply_patch',
    tool_input: { patch: '*** Begin Patch\n*** Update File: src/main.ts\n*** Add File: tests/new.spec.ts\n*** End Patch' },
  });
  assert.equal(result.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(result.hookSpecificOutput.permissionDecisionReason, /Verifier Guard/);
});

test('native UserPromptSubmit remembers explicit skills and Stop maps contract failures to a blocking decision', t => {
  const { hook, state } = fixture(t);
  hook('claude', 'UserPromptSubmit', { session_id: 'session-1', prompt: '/gstack-investigate inspect this bug' });
  assert.ok(fs.existsSync(path.join(state, 'native-sessions', 'claude-session-1.json')));
  const result = hook('claude', 'Stop', {
    session_id: 'session-1', agent_type: 'gstack-debugger', last_assistant_message: 'I am done', turn_id: 'turn-1',
  });
  assert.equal(result.decision, 'block');
  assert.match(result.reason, /SKILL_CONTRACT_UNMET gstack-investigate/);
  assert.deepEqual(hook('claude', 'Stop', {
    session_id: 'session-1', last_assistant_message: 'I am done', turn_id: 'turn-1',
  }), {});
});

test('native malformed pre-tool input fails closed while routing and lifecycle events fail open', t => {
  const { hook } = fixture(t);
  const blocked = hook('codex', 'PreToolUse', '{bad}', 0, true);
  assert.equal(blocked.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(hook('codex', 'SessionStart', { session_id: 's' }), {});
  assert.deepEqual(hook('codex', 'PostToolUse', { session_id: 's' }), {});
});
