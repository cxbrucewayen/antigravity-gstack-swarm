import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { paths } from '../runtime/core/index.mjs';
import { customNames, openaiMetadata } from './native.mjs';

const resources = ['references', 'templates', 'specialists', 'sections'];
const prefix = id => id === 'gstack' || id.startsWith('gstack-') ? id : 'gstack-' + id;

export function generate(host, runtime, out) {
  const args = ['--no-env-file', '--config=' + (paths.IS_WIN ? 'NUL' : '/dev/null'),
    'scripts/gen-skill-docs.ts', '--host', host, '--out-dir', out];
  const result = spawnSync(paths.resolveBun(), args, {
    cwd: runtime, env: paths.buildCleanEnv({ GSTACK_ROOT: runtime }), stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('GStack render failed: ' + host);
}

// Claude writes the router at the output root, alongside non-skill directories.
// Codex emits a directory per skill, including the router, beneath .agents/skills.
function discover(host, out) {
  const root = host === 'codex' ? path.join(out, '.agents/skills') : out;
  const sources = new Map();
  const add = (id, dir) => {
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return;
    const name = prefix(id);
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name) || sources.has(name)) {
      throw new Error('Invalid or duplicate upstream skill: ' + id);
    }
    if (!customNames.has(name)) sources.set(name, { id, dir });
  };
  if (host === 'claude') add('gstack', root);
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    if (item.isDirectory()) add(item.name, path.join(root, item.name));
  }
  if (!sources.has('gstack') || sources.size < 2) throw new Error('Incomplete upstream skills for ' + host);
  return sources;
}

function copyTree(source, dest, overwrite) {
  if (!fs.existsSync(source)) return;
  fs.cpSync(source, dest, {
    recursive: true, force: overwrite,
    filter: file => !file.endsWith('.tmpl') && !fs.lstatSync(file).isSymbolicLink(),
  });
}

function copySkill({ dir, id }, out, dest, runtime, name) {
  if (dir === out) {
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(dir, 'SKILL.md'), path.join(dest, 'SKILL.md'));
    for (const sub of resources) copyTree(path.join(dir, sub), path.join(dest, sub), true);
  } else {
    copyTree(dir, dest, true);
  }
  const base = name.replace(/^gstack-/, '');
  const src = name === 'gstack' ? runtime :
    path.join(runtime, fs.existsSync(path.join(runtime, base)) ? base : id);
  for (const sub of resources) copyTree(path.join(src, sub), path.join(dest, sub), false);
}

// Only rewrite actual command references in prose (never shell code, URLs or path segments).
function invocations(text, names, codex) {
  return text.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/gm).map((block, i) => i % 2 ? block :
    block.replace(/(^|[\s`"'(])\/([a-z0-9-]+)(?=$|[\s`"',:;)!?]|\.(?:\s|$))/gm, (match, before, id) =>
      names.has(prefix(id)) ? before + (codex ? '$' : '/') + prefix(id) : match)).join('');
}

// The generator embeds --out-dir in Claude section links, and assumes its own
// standard runtime location for shell commands. Neither is the installed skill tree.
function adapter(layout, runtime, out, names) {
  const codex = layout.host === 'codex';
  const skills = paths.toPosixPath(layout.skills);
  const root = paths.toPosixPath(runtime);
  const shellRoot = root.includes(' ') ? '"' + root + '"' : root;
  const tempPaths = [...new Set([out, paths.toPosixPath(out)])].map(temp =>
    new RegExp(temp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[/\\\\]([a-z0-9-]+)[/\\\\]', 'g'));
  return text => {
    let result = text;
    for (const temp of tempPaths) {
      result = result.replace(temp, (_, id) => skills + '/' + prefix(id) + '/');
    }
    if (result.includes(out) || result.includes(paths.toPosixPath(out))) throw new Error('Unresolved staging path');
    result = result.replace(/(gstack-skill-load preamble )([^`\n]*?\.md)(?=`)/g,
      (_, cmd, file) => cmd + (file.includes(' ') ? '"' + file + '"' : file));
    if (codex) {
      result = result.replaceAll('${CODEX_HOME:-~/.codex}/skills/gstack', () => shellRoot)
        .replaceAll('~/.codex/skills/gstack', () => shellRoot);
    }
    // Supplementary reference files can be shared Claude-source docs even on Codex.
    result = result.replaceAll('$HOME/.claude/skills/gstack', () => root)
      .replaceAll('~/.claude/skills/gstack', () => shellRoot);
    return invocations(result, names, codex);
  };
}

export function renderUpstream(stage, layout, runtime, out) {
  const sources = discover(layout.host, out);
  const names = new Set([...sources.keys(), ...customNames]);
  const adapt = adapter(layout, runtime, out, names);
  for (const [name, source] of sources) {
    const dest = path.join(stage, 'skills', name);
    copySkill(source, out, dest, runtime, name);
    for (const rel of fs.readdirSync(dest, { recursive: true })) {
      if (!rel.endsWith('.md')) continue;
      const file = path.join(dest, rel);
      let text = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
      if (rel === 'SKILL.md') {
        const header = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1];
        if (!header || !/^name: .+$/m.test(header) || !/^description:/m.test(header)) {
          throw new Error('Invalid upstream SKILL.md: ' + name);
        }
        text = text.replace(/^name: .+$/m, 'name: ' + name);
      }
      fs.writeFileSync(file, adapt(text));
    }
    if (layout.host === 'codex') {
      const yaml = path.join(dest, 'agents/openai.yaml');
      fs.mkdirSync(path.dirname(yaml), { recursive: true });
      const metadata = fs.existsSync(yaml) ? fs.readFileSync(yaml, 'utf8') : openaiMetadata(name, name);
      fs.writeFileSync(yaml, metadata.replace(/(\bdefault_prompt:\s*["']?Use )\$?[a-z0-9-]+/,
        (_, start) => start + '$' + name));
    }
  }
}
