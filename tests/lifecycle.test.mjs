import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { change, commitPackages } from '../installer/transaction.mjs';
import { resolveBash } from '../runtime/core/paths.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(file, 'utf8');

function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack lifecycle '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const runtime = path.join(home, 'runtime');
  const env = { ...process.env, HOME: home, USERPROFILE: home, GSTACK_ROOT: runtime, GSTACK_PROJECT_ROOT: home,
    CODEX_HOME: path.join(home, '.codex'), CLAUDE_CONFIG_DIR: path.join(home, '.claude') };
  const run = (exe, args, status = 0) => {
    const result = spawnSync(exe, args, { cwd: root, env, encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, status, [result.error, result.stdout, result.stderr].join('\n'));
    return result.stdout + result.stderr;
  };
  const cli = (action, code) => run(process.execPath, ['scripts/hosts.mjs', action, '--hosts', 'agy'], code);
  return { home, runtime, run, cli };
}

test('AGY package upgrade, rollback, shell uninstall and restore retain personal files and the runtime', t => {
  const { home, runtime, run, cli } = sandbox(t);
  const plugin = path.join(home, '.gemini/config/plugins/gstack-swarm');
  const source = path.join(runtime, '.agy/skills/gstack-review/SKILL.md');
  const installed = path.join(plugin, 'skills/gstack-review/SKILL.md');
  const personal = path.join(plugin, 'personal.txt');
  fs.mkdirSync(path.dirname(source), { recursive: true });
  fs.writeFileSync(source, 'v1');
  cli('deploy');
  fs.writeFileSync(personal, 'mine');
  fs.writeFileSync(source, 'v2');
  cli('upgrade');
  assert.equal(read(installed), 'v2');
  cli('rollback');
  assert.equal(read(installed), 'v1');
  fs.writeFileSync(installed, 'local edit');
  assert.match(cli('upgrade', 1), /Preserving/);
  assert.match(cli('uninstall', 1), /Preserving/);
  fs.writeFileSync(installed, 'v1');
  if (process.platform === 'win32') run('pwsh', ['-NoProfile', '-File', 'uninstall.ps1', '-Hosts', 'agy']);
  else run('bash', ['uninstall.sh', '--hosts', 'agy']);
  assert.ok(!fs.existsSync(installed));
  assert.equal(read(personal), 'mine');
  assert.equal(read(source), 'v2');
  const dispatch = path.join(runtime, 'bin/gstack-dispatch.mjs');
  assert.equal(JSON.parse(run(process.execPath, [dispatch, 'swarm', 'review', 'experts'])).length, 9);
  cli('rollback');
  assert.equal(read(installed), 'v1');
  assert.equal(read(personal), 'mine');
});

test('publication failure restores earlier hosts; lock and malformed journals fail closed', t => {
  const { home, cli } = sandbox(t);
  const layouts = ['codex', 'claude'].map(host => ({ host, agents: path.join(home, host, 'agents') }));
  const existing = path.join(home, 'prior');
  fs.writeFileSync(existing, 'old');
  const other = path.join(home, 'later');
  const stale = change(other, 'example', 'next');
  fs.writeFileSync(other, 'changed');
  assert.throws(() => commitPackages(layouts, layout => [
    layout.host === 'codex' ? change(existing, 'example', 'new') : stale,
  ]), /Changed during installation/);
  assert.equal(read(existing), 'old');
  assert.equal(read(other), 'changed');
  const backup = path.join(home, '.gemini/config/plugins/.gstack-swarm-agy-rollback.json');
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.writeFileSync(backup, JSON.stringify({ version: 1, host: 'agy', entries: [
    { key: 'plugin/skills/../../prior', expected: null, before: 'QQ==' },
  ] }));
  fs.writeFileSync(backup + '.lock', 'busy');
  assert.match(cli('rollback', 1), /EEXIST/);
  fs.unlinkSync(backup + '.lock');
  assert.match(cli('rollback', 1), /Invalid managed path/);
  assert.equal(read(existing), 'old');
});

test('POSIX lifecycle entry points parse and dry-run without writing host packages', t => {
  const { run, home } = sandbox(t);
  for (const file of ['install.sh', 'uninstall.sh']) run(resolveBash(), ['-n', file]);
  assert.match(run(resolveBash(), ['install.sh', '--dry-run', '--hosts', 'agy,codex,claude']), /agy, codex, claude/);
  assert.ok(!fs.existsSync(path.join(home, '.gemini')));
});
