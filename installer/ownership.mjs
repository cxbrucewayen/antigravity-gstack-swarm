import * as fs from 'node:fs';
import * as path from 'node:path';
import { change, contents, hash } from './transaction.mjs';
import { hookPaths } from './hooks.mjs';

const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const conflict = file => { throw new Error('Preserving unowned or modified file: ' + file); };

function inventory(stage) {
  const files = {};
  for (const rel of fs.readdirSync(stage, { recursive: true }).sort()) {
    const file = path.join(stage, rel);
    if (stat(file).isFile()) files[rel.split(path.sep).join('/')] = hash(contents(file));
  }
  return files;
}

function readManifest(layout, manifest) {
  if (!stat(manifest)) return {};
  const data = JSON.parse(contents(manifest));
  if (data?.owner !== 'gstack-swarm' || data.host !== layout.host || data.agents !== layout.agents ||
      !data.files || typeof data.files !== 'object' || Array.isArray(data.files)) conflict(manifest);
  return data.files;
}

// Resolve current installation roots, never paths supplied by a manifest/backup.
export function destination(layout, key, previous) {
  if (key === 'manifest') return { file: layout.manifest };
  const agy = layout.host === 'agy';
  if (!agy && key === 'config') return { file: hookPaths(layout).configFile };
  if (!agy && key === 'hooks-manifest') return { file: hookPaths(layout).manifestFile };
  if (agy && key === 'overlay-manifest') return { file: layout.overlayManifest };
  const [kind, name, ...tail] = key.split('/');
  const agent = !agy && kind === 'agents' && !tail.length &&
    /^gstack-[a-z0-9-]+\.(toml|md)$/.test(name) && name.endsWith(layout.host === 'codex' ? '.toml' : '.md');
  const skill = !agy && kind === 'skills' && /^gstack(?:-[a-z0-9-]+)?$/.test(name) && tail.length;
  const plugin = agy && kind === 'plugin' && (tail.length ?
    ['assets', 'skills', 'hooks', 'rules'].includes(name) : ['plugin.json', 'hooks.json'].includes(name));
  const overlay = agy && kind === 'overlay' && /^overlay\/(core\/[\w./-]+|bin\/gstack-(?:dispatch|swarm(?:-lock|-cli)?|test-matrix)|hosts\/(?:(?:agy|native)-session|team-cli)|hooks\/native-hook)\.mjs$/.test(key);
  const parts = [name, ...tail];
  if (!(agent || skill || plugin || overlay) || parts.some(part => !part || /[\\:\0]|[. ]$/.test(part))) {
    throw new Error('Invalid managed path: ' + key);
  }
  const root = layout[kind];
  let dir = root;
  const leaf = parts.pop();
  if (stat(dir) && !stat(dir).isDirectory()) conflict(dir);
  for (const [index, part] of parts.entries()) {
    dir = path.join(dir, part);
    const info = stat(dir);
    if (info && !info.isDirectory()) conflict(dir);
    if (info && skill && previous && index === 0 && !Object.hasOwn(previous, 'skills/' + name + '/SKILL.md')) conflict(dir);
  }
  return { file: path.join(dir, leaf), root };
}

export function prepare(layout, stage, overlay = false) {
  const key = overlay ? 'overlay-manifest' : 'manifest';
  const { file: manifest } = destination(layout, key);
  const previous = readManifest(layout, manifest);
  const files = stage ? inventory(stage) : {};
  const changes = [];
  for (const rel of new Set([...Object.keys(previous), ...Object.keys(files)])) {
    if (!rel.includes('/') || rel.startsWith('overlay/') !== overlay) throw new Error('Invalid managed path: ' + rel);
    const { file, root } = destination(layout, rel, previous);
    const value = files[rel] ? contents(path.join(stage, rel)) : null;
    const item = change(file, rel, value, root);
    const existing = hash(item.before);
    const identicalOverlay = overlay && !previous[rel] && existing === files[rel];
    if (existing && existing !== previous[rel] && !identicalOverlay) conflict(file);
    if (hash(value) !== (files[rel] || null)) throw new Error('Staged content changed: ' + rel);
    if (!item.mode && overlay && rel.startsWith('overlay/bin/')) item.mode = 0o755;
    changes.push(item);
  }
  const data = { owner: 'gstack-swarm', host: layout.host, agents: layout.agents, files };
  changes.push(change(manifest, key, stage ? JSON.stringify(data, null, 2) + '\n' : null));
  return changes;
}
