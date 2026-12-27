// Use this checkout's engine during development, and the installed sibling runtime otherwise.
// Resolve from this module, never from a project cwd supplied in a hook event.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const checkout = fileURLToPath(new URL('../../runtime/', import.meta.url));
const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
const runtime = fs.existsSync(path.join(checkout, 'core', 'index.mjs'))
  ? checkout
  : process.env.GSTACK_ROOT || path.join(home, '.gemini', 'gstack');

export const core = await import(pathToFileURL(path.join(runtime, 'core', 'index.mjs')).href);
export const { agyContext, detectSwarmWorkerRole } =
  await import(pathToFileURL(path.join(runtime, 'hosts', 'agy-session.mjs')).href);

// v1 helper exports remain available to existing Antigravity extensions.
export const {
  IS_WIN, homeDir, gstackRoot, stateRoot, toPosixPath, toMsysPath, resolveBash, resolveBun, buildCleanEnv,
} = core.paths;

export function pluginRoot() {
  return process.env.PLUGIN_ROOT || path.join(homeDir(), '.gemini', 'config', 'plugins', 'gstack-swarm');
}
