import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../runtime/', import.meta.url));

export function extendedInstall(runtime, plugin) {
  const lock = path.join(runtime, 'bin/gstack-swarm-lock.mjs');
  return fs.existsSync(path.join(plugin, 'hooks/win-browse-daemon.mjs')) ||
    (fs.existsSync(lock) && /\bteam-start\b/.test(fs.readFileSync(lock, 'utf8')));
}

// Keep relative imports intact both in the original checkout overlay and in a CLI skill.
export function copyRuntime(destination, { agy = false } = {}) {
  const files = [
    'core', 'hosts/agy-session.mjs',
    'hosts/native-session.mjs', 'hosts/team-cli.mjs', 'hooks/native-hook.mjs',
    'bin/gstack-swarm-cli.mjs', 'bin/gstack-swarm.mjs', 'bin/gstack-swarm-lock.mjs',
    'bin/gstack-test-matrix.mjs', 'bin/gstack-dispatch.mjs',
  ];
  if (agy) files.push('hosts/agy.ts');
  for (const relative of files) {
    fs.cpSync(path.join(source, relative), path.join(destination, relative), { recursive: true });
  }
}
