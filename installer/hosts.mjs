import * as fs from 'node:fs';
import * as path from 'node:path';
import { HOSTS, paths, requireHost } from '../runtime/core/index.mjs';
import { extendedInstall } from './runtime.mjs';

function onPath(command) {
  const extensions = paths.IS_WIN ? ['.exe', '.cmd', '.bat', '.ps1'] : [''];
  return (process.env.PATH || '').split(path.delimiter).filter(Boolean).some(dir =>
    extensions.some(ext => {
      const file = path.join(dir.replace(/^"|"$/g, ''), command + ext);
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return fs.statSync(file).isFile();
      } catch { return false; }
    }));
}

export function resolveHosts(spec = 'agy', found = onPath) {
  const names = spec.toLowerCase().split(',').map(x => x.trim());
  if (names.length === 1 && names[0] === 'auto') {
    const detected = HOSTS.filter(host => found(host) || (host === 'agy' && found('antigravity')));
    if (!detected.length) throw new Error('No supported CLI on PATH. Specify agy, codex or claude explicitly.');
    return detected;
  }
  return [...new Set(names.map(requireHost))];
}

export function hostPaths(host) {
  requireHost(host);
  const home = paths.homeDir();
  if (host === 'agy') {
    const plugin = path.join(home, '.gemini/config/plugins/gstack-swarm');
    const overlay = path.resolve(paths.gstackRoot());
    return { host, plugin, skills: path.join(plugin, 'skills'), overlay,
      manifest: path.join(plugin, '.gstack-swarm-agy.json'),
      overlayManifest: path.join(overlay, '.gstack-swarm-overlay.json') };
  }
  const codex = host === 'codex';
  const config = codex ? process.env.CODEX_HOME : process.env.CLAUDE_CONFIG_DIR;
  const base = path.resolve(config || path.join(home, codex ? '.codex' : '.claude'));
  const skills = path.join(codex ? path.resolve(home, '.agents') : base, 'skills');
  const agents = path.join(base, 'agents');
  return {
    host, base, skills, agents,
    manifest: path.join(skills, '.gstack-swarm-' + host + '.json'),
    hooksConfig: path.join(base, codex ? 'hooks.json' : 'settings.json'),
    hooksManifest: path.join(base, '.gstack-swarm-' + host + '-hooks.json'),
  };
}

export function installPlan(hosts, runtime, plugin) {
  const hasAgy = hosts.includes('agy');
  const extended = extendedInstall(runtime, plugin);
  const available = fs.existsSync(path.join(runtime, 'scripts/gen-skill-docs.ts'));
  const installed = fs.existsSync(path.join(plugin, 'plugin.json'));
  // The legacy agy-only update retains its pre-flight guard. Adding a CLI to a working
  // installation never pulls git or replaces the installed plugin, including custom builds.
  if (available && (!hasAgy || (hosts.length > 1 && installed))) return 'reuse';
  if (extended) throw new Error('Extended GStack installation detected. Preserve it; see docs/phase-1.md.');
  if (fs.existsSync(runtime) && (!hasAgy || !fs.existsSync(path.join(runtime, '.git')))) {
    throw new Error('Preserving existing directory; expected a GStack checkout at ' + runtime);
  }
  return 'bootstrap';
}
