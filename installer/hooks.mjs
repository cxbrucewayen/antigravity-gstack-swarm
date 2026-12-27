import { change, contents } from './transaction.mjs';
import * as path from 'node:path';

const own = 'gstack-swarm';
const managedEvents = ['PreToolUse', 'PermissionRequest', 'UserPromptSubmit', 'Stop', 'SubagentStop', 'SessionStart', 'SubagentStart', 'PostToolUse'];

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',')}}`;
  }
  return JSON.stringify(value);
}

function readJson(file, fallback) {
  const text = contents(file)?.toString('utf8');
  if (!text) return fallback;
  if (!text.trim()) return fallback;
  try { return JSON.parse(text); }
  catch (error) { throw new Error(`Invalid JSON in ${file}: ${error.message}`); }
}

function commandFor(layout, event) {
  const script = path.join(layout.skills, 'gstack-swarm', 'runtime', 'native-hook.mjs');
  return `node "${script}" --host ${layout.host} --event ${event}`;
}

export function nativeHookEntries(layout) {
  const matcher = 'Bash|PowerShell|Shell|Edit|Write|NotebookEdit|apply_patch|patch|edit_file|write_file';
  const entry = event => ({
    matcher: event === 'PreToolUse' || event === 'PermissionRequest' ? matcher : '',
    hooks: [{ type: 'command', command: commandFor(layout, event), timeout: 10 }],
  });
  const events = {};
  for (const event of managedEvents) events[event] = [entry(event)];
  return events;
}

function removeExact(config, recorded) {
  for (const [event, entries] of Object.entries(recorded || {})) {
    if (!Array.isArray(config.hooks?.[event])) throw new Error(`Managed hook event missing: ${event}`);
    for (const expected of entries) {
      const index = config.hooks[event].findIndex(item => stable(item) === stable(expected));
      if (index < 0) throw new Error(`Managed ${event} hook was changed or removed; restore it before updating.`);
      config.hooks[event].splice(index, 1);
    }
  }
}

function containsCommand(config, command) {
  return Object.values(config.hooks || {}).flatMap(list => Array.isArray(list) ? list : [])
    .some(item => item?.hooks?.some(hook => hook?.command === command));
}

function cleanHooks(config) {
  if (!config.hooks || typeof config.hooks !== 'object') return;
  for (const event of managedEvents) {
    if (Array.isArray(config.hooks[event]) && config.hooks[event].length === 0) delete config.hooks[event];
  }
  if (!Object.keys(config.hooks).length) delete config.hooks;
}

const json = value => JSON.stringify(value, null, 2) + '\n';

export function hookPaths(layout) {
  const base = layout.base || path.dirname(layout.agents);
  return {
    configFile: layout.hooksConfig || path.join(base, layout.host === 'codex' ? 'hooks.json' : 'settings.json'),
    manifestFile: layout.hooksManifest || path.join(base, '.gstack-swarm-' + layout.host + '-hooks.json'),
  };
}

function verifyManifest(layout, manifest, config) {
  if (manifest?.owner !== own || manifest.host !== layout.host || manifest.config !== config ||
      stable(manifest.events) !== stable(nativeHookEntries(layout))) throw new Error('Invalid hook manifest: ' + layout.host);
}

export function prepareNativeHooks(layout) {
  const { configFile, manifestFile } = hookPaths(layout);
  const existingManifest = readJson(manifestFile, null);
  const existing = readJson(configFile, {});
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) throw new Error(`Hook config must be an object: ${configFile}`);
  if (existingManifest) {
    verifyManifest(layout, existingManifest, configFile);
    removeExact(existing, existingManifest.events);
  }
  if (!existing.hooks) existing.hooks = {};
  if (typeof existing.hooks !== 'object' || Array.isArray(existing.hooks)) throw new Error(`Hook config hooks must be an object: ${configFile}`);

  const entries = nativeHookEntries(layout);
  for (const [event, list] of Object.entries(entries)) {
    if (event in existing.hooks && !Array.isArray(existing.hooks[event])) throw new Error('Invalid existing hook: ' + event);
    existing.hooks[event] ??= [];
    for (const item of list) {
      const command = item.hooks[0].command;
      if (containsCommand(existing, command)) throw new Error(`Unmanaged native hook already uses ${command}`);
      existing.hooks[event].push(item);
    }
  }
  const nextManifest = { owner: own, phase: 3, host: layout.host, config: configFile, events: entries };
  return [change(configFile, 'config', json(existing)), change(manifestFile, 'hooks-manifest', json(nextManifest))];
}

export function removeNativeHooks(layout) {
  const { configFile, manifestFile } = hookPaths(layout);
  if (!contents(manifestFile)) return [];
  const manifest = readJson(manifestFile, null);
  verifyManifest(layout, manifest, configFile);
  const config = readJson(configFile, {});
  removeExact(config, manifest.events);
  cleanHooks(config);
  return [change(configFile, 'config', json(config)), change(manifestFile, 'hooks-manifest', null)];
}
