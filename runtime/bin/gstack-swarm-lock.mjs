#!/usr/bin/env node
/** Backward-compatible CLI + library facade. Only the agy adapter reads transcripts. */
import * as path from 'node:path';
import { normalizeRole, requireHost, roleFromAgentType, roleKey } from '../core/contracts/identity.mjs';
import { checkOwnership } from '../core/policies/ownership.mjs';
import { lockStore } from '../core/state/locks.mjs';
import { agyContext } from '../hosts/agy-session.mjs';
import { isMain, parseFlags } from './gstack-swarm-cli.mjs';

export { stateRoot } from '../core/paths.mjs';
export { baseShardRole, roleFromAgentType, roleKey } from '../core/contracts/identity.mjs';
export { normalizePosix, globToRegExp } from '../core/policies/ownership.mjs';
export { detectSwarmWorkerRole, isCoordinatorTranscript } from '../hosts/agy-session.mjs';

export function checkSwarmOwnership(input) {
  const host = requireHost(input.host ?? 'agy');
  const sessionId = input.sessionId ?? input.conversationId;
  const context = host === 'agy'
    ? agyContext({ ...input, conversationId: sessionId })
    : { host, sessionId, cwd: input.cwd, role: input.role };
  return checkOwnership({
    ...context, filePath: input.filePath,
    scratchRoots: [...(context.scratchRoots || []), ...(input.extraAllowedRoots || [])],
  });
}

function listOfGlobs(value) {
  return value ? String(value).split(',').map(s => s.trim()).filter(Boolean) : [];
}

function main([cmd, ...rest]) {
  const flags = parseFlags(rest);
  const host = requireHost(flags.host ?? 'agy');
  const store = lockStore(host);
  if (flags.role === true) throw new Error('--role requires a role name.');
  const role = normalizeRole(flags.role);
  const key = role ? roleKey(role) : flags.id;
  if (cmd === 'set') {
    const id = key || (host === 'agy' && process.env.ANTIGRAVITY_CONVERSATION_ID);
    if (!id || id === true) throw new Error('Usage: gstack swarm-lock set (--id <id> | --role <role>) --allow "dir/**" [--deny "dir/**"] [--worker <name>] [--cwd <dir>]');
    const record = {
      id, worker: flags.worker || role || id, cwd: path.resolve(String(flags.cwd || process.cwd())),
      allow: listOfGlobs(flags.allow), deny: listOfGlobs(flags.deny), updatedAt: new Date().toISOString(),
    };
    const file = store.save(record);
    console.log(`SWARM_LOCK_SET: ${file} (allow=${record.allow.join('|') || '*'} deny=${record.deny.join('|') || 'none'})`);
  } else if (cmd === 'freeze-session' || cmd === 'unfreeze-session') {
    const id = role ? key : flags.session || key;
    if (cmd === 'unfreeze-session' && flags.all) {
      store.unfreezeAll();
      console.log('SESSION_FREEZE_CLEARED: all');
      return;
    }
    if (!id || id === true) throw new Error(`Usage: gstack swarm-lock ${cmd} (--session <id> | --role <role>) [--dir <path>]`);
    if (cmd === 'freeze-session') {
      const dir = path.resolve(String(flags.dir || flags._[0] || process.cwd()));
      store.freeze(id, dir);
      console.log(`SESSION_FREEZE_SET: session=${id} dir=${dir}`);
    } else {
      store.unfreeze(id);
      console.log(`SESSION_FREEZE_CLEARED: ${id}`);
    }
  } else if (cmd === 'clear') {
    if (flags.all) store.clearAll();
    else if (key && key !== true) store.clear(key);
    else throw new Error('Usage: gstack swarm-lock clear --id <id> | --role <role> | --all');
    console.log(`SWARM_LOCK_CLEARED: ${flags.all ? 'all' : key}`);
  } else if (cmd === 'list') {
    const records = store.list();
    if (!records.length) console.log('SWARM_LOCKS: none');
    for (const r of records) {
      console.log(`${r.id}\tworker=${r.worker}\tallow=[${(r.allow || []).join(', ')}]\tdeny=[${(r.deny || []).join(', ')}]\tcwd=${r.cwd}`);
    }
  } else if (cmd === 'check') {
    const res = checkSwarmOwnership({
      host, conversationId: String(flags.id || ''), transcriptPath: flags.transcript,
      role: role || roleFromAgentType(flags['agent-type']) || undefined,
      filePath: String(flags.file || ''), cwd: flags.cwd ? String(flags.cwd) : process.cwd(),
    });
    console.log(JSON.stringify(res));
    process.exitCode = res.allowed ? 0 : 1;
  } else {
    console.log('Commands: set | clear | list | check | freeze-session | unfreeze-session');
    console.log('Scope: [--host agy|codex|claude] [--role <role>] (default host: agy)');
  }
}

if (isMain(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (err) { console.error(err.message); process.exitCode = 2; }
}
