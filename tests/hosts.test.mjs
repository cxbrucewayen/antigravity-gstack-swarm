import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deploy, remove, rollback } from '../installer/deploy.mjs';
import { hostPaths, installPlan, resolveHosts } from '../installer/hosts.mjs';
import { roleFromAgentType, paths } from '../runtime/core/index.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(file, 'utf8');
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack multi '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const runtime = path.join(home, '.gemini/gstack');
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, GSTACK_ROOT: runtime, GSTACK_PROJECT_ROOT: home,
    GSTACK_STATE_ROOT: path.join(home, 'state'), CODEX_HOME: path.join(home, 'codex config'),
    CLAUDE_CONFIG_DIR: path.join(home, 'claude config'),
  };
  const layouts = ['codex', 'claude'].map(host => {
    const skills = path.join(home, host === 'codex' ? '.agents' : 'claude config', 'skills');
    return { host, skills, agents: path.join(home, host + ' config', 'agents'),
      manifest: path.join(skills, '.gstack-swarm-' + host + '.json') };
  });
  const plugin = path.join(home, '.gemini/config/plugins/gstack-swarm');
  function run(exe, args, status = 0) {
    const p = spawnSync(exe, args, { env, cwd: home, encoding: 'utf8', timeout: 30000 });
    assert.equal(p.status, status, [p.error, p.stdout, p.stderr].join('\n'));
    return p.stdout + p.stderr;
  }
  const cli = (...args) => run(process.execPath, [path.join(repo, 'scripts/hosts.mjs'), ...args]);
  return { home, runtime, plugin, layouts, run, cli };
}

function upstream(host, runtime, out) {
  const codex = host === 'codex';
  const root = codex ? path.join(out, '.agents/skills') : out;
  const skill = id => path.join(root, codex && id ? 'gstack-' + id : id || (codex ? 'gstack' : ''));
  for (const id of ['', 'review', 'investigate', 'ship']) {
    const body = codex ? 'GSTACK_ROOT=${CODEX_HOME:-~/.codex}/skills/gstack' :
      'hooks: keep\n!`~/.claude/skills/gstack/bin/gstack-skill-load preamble ' + out + '/review/sections/preamble.md`';
    write(path.join(skill(id), 'SKILL.md'), `---\nname: ${id || 'gstack'}\ndescription: example\n---\ninvoke /review or /ship.\n${body}\n`);
  }
  write(path.join(skill('review'), 'sections/preamble.md'), 'generated');
  write(path.join(skill('ship'), 'DRIVER.md'), 'driver');
  if (codex) write(path.join(skill('review'), 'agents/openai.yaml'), 'interface:\n  default_prompt: "Use $review for the diff."\n');
  write(path.join(root, 'bin/other.txt'), 'not a skill');
}

test('host selection: preserve agy default, deduplicate, detect aliases, reject partial or empty inputs', () => {
  assert.deepEqual(resolveHosts(), ['agy']);
  assert.deepEqual(resolveHosts('agy, Codex,claude,codex'), ['agy', 'codex', 'claude']);
  assert.deepEqual(resolveHosts('auto', h => ['antigravity', 'claude'].includes(h)), ['agy', 'claude']);
  assert.deepEqual(resolveHosts('auto', () => true), ['agy', 'codex', 'claude']);
  assert.throws(() => resolveHosts('auto', () => false), /No supported/);
  for (const value of ['codex,unknown', 'auto,claude', 'agy,', '']) assert.throws(() => resolveHosts(value));
  assert.throws(() => hostPaths('other'));
});

test('plans isolate CLI-only and existing extended installs from the legacy bootstrap', t => {
  const { cli, plugin, runtime, home, layouts, run } = fixture(t);
  assert.equal(cli('plan').trim(), 'bootstrap:agy');
  assert.equal(cli('plan', '--hosts', 'codex').trim(), 'bootstrap:codex');
  const args = ['agy,codex,claude'];
  const dry = paths.IS_WIN
    ? run('pwsh', ['-NoProfile', '-File', path.join(repo, 'install.ps1'), '-Hosts', ...args, '-DryRun'])
    : run('bash', [path.join(repo, 'install.sh'), '--hosts', ...args, '--dry-run']);
  for (const l of layouts) {
    assert.ok(dry.includes(l.agents) && dry.includes(l.skills), dry);
    assert.ok(!fs.existsSync(l.skills));
  }
  assert.ok(!fs.existsSync(path.join(home, '.gemini')));
  write(path.join(runtime, 'unrelated'), 'user');
  assert.throws(() => installPlan(['codex'], runtime, plugin), /Preserving/);
  write(path.join(runtime, 'scripts/gen-skill-docs.ts'), '// fixture');
  write(path.join(runtime, 'bin/gstack-swarm-lock.mjs'), '// team-start');
  assert.equal(cli('plan', '--hosts', 'claude,codex').trim(), 'reuse:claude,codex');
  write(path.join(plugin, 'plugin.json'), '{}');
  write(path.join(plugin, 'hooks/win-browse-daemon.mjs'), '// keep');
  assert.equal(cli('plan', '--hosts', ...args).trim(), 'reuse:agy,codex,claude');
  assert.throws(() => installPlan(['agy'], runtime, plugin), /Extended/);
});

test('native packages: symbols, resources, host paths, agent contracts, and the bundled lock/QA CLI', t => {
  const { layouts, runtime, run, plugin } = fixture(t);
  write(path.join(runtime, 'bin/gstack-swarm-lock.mjs'), '// team-start');
  write(path.join(plugin, 'hooks/win-browse-daemon.mjs'), '// custom');
  for (const folder of ['specialists', 'references', 'templates', 'sections']) {
    write(path.join(runtime, 'review', folder, 'file.md'), '~/.claude/skills/gstack/bin/gstack-tool');
  }
  write(path.join(runtime, 'review/sections/preamble.md'), 'stale');
  write(path.join(runtime, 'review/sections/unused.md.tmpl'), 'template');
  deploy(layouts, runtime, upstream);
  for (const { host, agents, skills } of layouts) {
    const codex = host === 'codex';
    const prefix = codex ? '$' : '/';
    const names = fs.readdirSync(skills).filter(name => name.startsWith('gstack'));
    assert.equal(names.length, 7);
    for (const name of names) {
      const text = read(path.join(skills, name, 'SKILL.md'));
      assert.ok(text.startsWith('---\nname: ' + name + '\n'));
      assert.doesNotMatch(text, /gstack-hosts-|open_board|swarm_wait|<appData>|run_command|write_file|PreToolUse/);
      if (codex) assert.ok(read(path.join(skills, name, 'agents/openai.yaml')).includes('Use $' + name + ' '));
    }
    const review = read(path.join(skills, 'gstack-review/SKILL.md'));
    assert.ok(review.includes(prefix + 'gstack-review or ' + prefix + 'gstack-ship.'));
    assert.ok(review.includes(paths.toPosixPath(runtime)));
    if (!codex) assert.ok(review.includes('preamble "' + paths.toPosixPath(skills) + '/gstack-review/sections/preamble.md"'));
    assert.equal(read(path.join(skills, 'gstack-review/sections/preamble.md')), 'generated');
    assert.equal(read(path.join(skills, 'gstack-ship/DRIVER.md')), 'driver');
    assert.ok(!fs.existsSync(path.join(skills, 'gstack-review/sections/unused.md.tmpl')));
    for (const folder of ['specialists', 'references', 'templates', 'sections']) {
      assert.ok(read(path.join(skills, 'gstack-review', folder, 'file.md')).includes(paths.toPosixPath(runtime)));
    }
    assert.match(read(path.join(skills, 'gstack-investigate/SKILL.md')), /3-Strike/);
    assert.match(read(path.join(skills, 'gstack-qa-tester/SKILL.md')), /gate --env both/);
    const all = fs.readdirSync(agents);
    assert.equal(all.length, 14);
    for (const file of all) {
      const name = path.parse(file).name;
      const text = read(path.join(agents, file));
      const role = roleFromAgentType(name);
      assert.ok(role && text.includes('--host ' + host + ' --role ' + role + ' '));
      assert.doesNotMatch(text, /^(model|tools|sandbox_mode|mcp_servers)\s*[:=]/m);
      if (codex) {
        assert.ok(file.endsWith('.toml'));
        const values = Object.fromEntries(text.trim().split('\n').map(line => {
          const [, key, value] = /^(\w+) = (.+)$/.exec(line);
          return [key, JSON.parse(value)];
        }));
        assert.equal(values.name, name);
        assert.ok(values.description && values.developer_instructions);
      } else {
        assert.ok(file.endsWith('.md') && text.startsWith('---\nname: ' + name + '\ndescription: '));
      }
    }
    const entry = path.join(skills, 'gstack-swarm/runtime/gstack.mjs');
    const result = JSON.parse(run(process.execPath, [entry, 'swarm', 'task', 'add', '--title', host]));
    assert.equal(result.id, codex ? 'TASK-001' : 'TASK-002');
    assert.equal(JSON.parse(run(process.execPath, [entry, 'swarm', 'task', 'list']))[0].title, 'codex');
    const output = run(process.execPath, [entry, 'swarm-lock', 'check', '--host', host,
      '--agent-type', 'gstack-qa-tester', '--file', 'src/main.ts'], 1);
    assert.equal(JSON.parse(output).allowed, false);
    assert.match(run(process.execPath, [entry, 'test-matrix', 'help']), /Designer commands/);
  }
  assert.equal(read(path.join(runtime, 'bin/gstack-swarm-lock.mjs')), '// team-start');
  assert.equal(read(path.join(plugin, 'hooks/win-browse-daemon.mjs')), '// custom');
  assert.ok(!fs.existsSync(path.join(runtime, 'core')));
});

test('preflight checks every CLI host before publishing, including existing roles, directories and links', t => {
  const { layouts, runtime, home } = fixture(t);
  const [codex, claude] = layouts;
  const file = path.join(claude.agents, 'gstack-architect.md');
  write(file, 'mine');
  assert.throws(() => deploy(layouts, runtime, upstream), /Preserving/);
  assert.equal(read(file), 'mine');
  assert.ok(!fs.existsSync(codex.skills));
  const skill = path.join(codex.skills, 'gstack-ship');
  write(path.join(skill, 'mine.md'), 'keep');
  assert.throws(() => deploy([codex], runtime, upstream), /Preserving/);
  assert.equal(read(path.join(skill, 'mine.md')), 'keep');
  fs.symlinkSync(home, path.join(codex.skills, 'gstack'), paths.IS_WIN ? 'junction' : 'dir');
  assert.throws(() => deploy([codex], runtime, upstream), /Preserving/);
  assert.ok(!fs.existsSync(path.join(home, 'SKILL.md')));
});

test('upgrade is reversible, including an uninstall, without overwriting later user edits', t => {
  const { layouts, runtime, cli } = fixture(t);
  const codex = layouts[0];
  const driver = path.join(codex.skills, 'gstack-ship/DRIVER.md');
  const hooks = path.join(path.dirname(codex.agents), 'hooks.json');
  write(hooks, '{"user":true}');
  deploy([codex], runtime, upstream);
  const upgrade = (host, runtime, out) => {
    upstream(host, runtime, out);
    write(path.join(out, '.agents/skills/gstack-ship/DRIVER.md'), 'v2');
  };
  deploy([codex], runtime, upgrade);
  deploy([codex], runtime, upgrade);
  write(driver, 'private');
  assert.throws(() => rollback([codex]), /modified/);
  assert.equal(read(driver), 'private');
  write(driver, 'v2');
  cli('rollback', '--hosts', 'codex');
  assert.equal(read(driver), 'driver');
  assert.throws(() => rollback([codex]), /No rollback/);
  cli('uninstall', '--hosts', 'codex');
  assert.deepEqual(JSON.parse(read(hooks)), { user: true });
  rollback([codex]);
  assert.equal(read(driver), 'driver');
  assert.equal(JSON.parse(read(hooks)).hooks.Stop.length, 1);
});

test('managed reinstall and scoped uninstall preserve custom files, modifications and other hosts', t => {
  const { layouts, runtime, cli } = fixture(t);
  const [codex, claude] = layouts;
  const config = path.join(claude.agents, '../settings.json');
  write(config, '{"hooks":{},"mcpServers":{}}');
  deploy(layouts, runtime, upstream);
  const first = read(codex.manifest);
  const personal = path.join(codex.skills, 'gstack-review/personal.md');
  write(personal, 'personal');
  deploy(layouts, runtime, upstream);
  assert.equal(read(codex.manifest), first);
  const edited = path.join(claude.skills, 'gstack-review/SKILL.md');
  write(edited, 'edited');
  assert.throws(() => deploy(layouts, runtime, upstream), /modified/);
  assert.throws(() => remove(layouts), /modified/);
  assert.match(cli('uninstall', '--hosts', 'codex'), /native-only/);
  assert.equal(read(personal), 'personal');
  const settings = JSON.parse(read(config));
  assert.deepEqual(settings.mcpServers, {});
  assert.equal(settings.hooks.PreToolUse.length, 1);
  assert.equal(settings.hooks.Stop.length, 1);
  assert.equal(read(edited), 'edited');
  assert.ok(!fs.existsSync(codex.manifest));
  assert.ok(!fs.existsSync(path.join(codex.agents, 'gstack-coordinator.toml')));
  assert.ok(fs.existsSync(claude.manifest));
  assert.match(cli('uninstall', '--hosts', 'agy'), /plugin-only/);
});

test('failed or incomplete render leaves existing packages intact; a valid update replaces only managed files', t => {
  const { layouts, runtime } = fixture(t);
  const [codex] = layouts;
  deploy([codex], runtime, upstream);
  const driver = path.join(codex.skills, 'gstack-ship/DRIVER.md');
  const render = (host, runtime, out) => {
    upstream(host, runtime, out);
    if (host === 'claude') write(path.join(out, 'review/SKILL.md'), 'broken');
    else write(path.join(out, '.agents/skills/gstack-ship/DRIVER.md'), 'updated');
  };
  assert.throws(() => deploy(layouts, runtime, render), /Invalid upstream SKILL/);
  assert.equal(read(driver), 'driver');
  deploy([codex], runtime, render);
  assert.equal(read(driver), 'updated');
  remove([codex]);
  assert.ok(!fs.existsSync(driver));
});

test('uninstall rejects out-of-scope paths even when a manifest contains an authentic file digest', t => {
  const { layouts, runtime } = fixture(t);
  const [codex] = layouts;
  deploy([codex], runtime, upstream);
  const manifest = JSON.parse(read(codex.manifest));
  const victim = path.join(codex.skills, 'user.txt');
  write(victim, 'driver');
  manifest.files['skills/gstack-ship/../user.txt'] = manifest.files['skills/gstack-ship/DRIVER.md'];
  write(codex.manifest, JSON.stringify(manifest));
  assert.throws(() => remove([codex]), /Invalid managed path/);
  assert.equal(read(victim), 'driver');
  assert.ok(fs.existsSync(path.join(codex.skills, 'gstack-ship/DRIVER.md')));
});

test('native lifecycle hooks merge, reinstall idempotently, and protect user edits', t => {
  const { layouts, runtime } = fixture(t);
  const [codex, claude] = layouts;
  const codexHooks = path.join(path.dirname(codex.agents), 'hooks.json');
  const claudeSettings = path.join(path.dirname(claude.agents), 'settings.json');
  write(codexHooks, JSON.stringify({ custom: true, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'user-hook' }] }] } }));
  write(claudeSettings, JSON.stringify({ custom: true, hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'user-stop' }] }] } }));
  deploy(layouts, runtime, upstream);
  const codexFirst = JSON.parse(read(codexHooks));
  const claudeFirst = JSON.parse(read(claudeSettings));
  assert.equal(codexFirst.custom, true);
  assert.equal(codexFirst.hooks.PreToolUse.length, 2);
  assert.equal(claudeFirst.custom, true);
  assert.equal(claudeFirst.hooks.Stop.length, 2);
  deploy(layouts, runtime, upstream);
  assert.equal(JSON.parse(read(codexHooks)).hooks.PreToolUse.length, 2);
  const managed = JSON.parse(read(claudeSettings));
  managed.hooks.Stop[1].hooks[0].command = 'user-edited-managed-hook';
  write(claudeSettings, JSON.stringify(managed));
  assert.throws(() => deploy(layouts, runtime, upstream), /Managed Stop hook was changed/);
  assert.throws(() => remove([claude]), /Managed Stop hook was changed/);
  write(claudeSettings, JSON.stringify(claudeFirst));
  remove([codex]);
  const after = JSON.parse(read(codexHooks));
  assert.equal(after.custom, true);
  assert.equal(after.hooks.PreToolUse.length, 1);
  assert.ok(fs.existsSync(claudeSettings));
});
