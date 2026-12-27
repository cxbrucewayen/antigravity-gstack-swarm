import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { IS_WIN, buildCleanEnv, gstackRoot, resolveBash, stateRoot, toMsysPath } from '../paths.mjs';
import { switchEnabled } from '../state/settings.mjs';
import { checkOwnership, inScratchSpace, normalizePosix } from './ownership.mjs';

/** Cheap pre-filter: only commands mentioning one of these reach upstream check-careful.sh. */
export const WATCHED_RE = /\b(rm|del|erase|rd|rmdir|remove-item|ri|shred|unlink|rsync|find|drop|truncate|delete|flushall|prisma|dropdb|push|reset|checkout|restore|clean|stash|worktree|filter-branch|bfg|reflog|terraform|aws|gcloud|az|kubectl|docker|format-volume|clear-disk|clear-content|encodedcommand|enc|iex|invoke-expression|start-process|mkfs|dd|base64)\b|\[io\.(directory|file)\]|[$]\{?ifs\}?/i;

/**
 * Runs an upstream gstack check script (careful/freeze), which speaks the Claude Code hook
 * protocol, and normalises its answer to { decision: 'allow' | 'ask' | 'deny', reason }.
 * Throws when the script prints something that is not JSON (callers decide fail-open/closed).
 */
export function runUpstreamCheck(scriptPath, claudeShapedPayload) {
  const r = spawnSync(resolveBash(), [toMsysPath(scriptPath)], {
    input: JSON.stringify(claudeShapedPayload),
    encoding: 'utf8',
    timeout: 8000,
    env: buildCleanEnv(),
  });
  if (r.error) throw r.error;
  const out = (r.stdout || '').trim();
  if (r.status !== 0 && !out) throw new Error('Upstream check failed: ' + (r.signal || r.status));
  if (!out || out === '{}') return { decision: 'allow' };
  const parsed = JSON.parse(out);
  const dec = parsed?.hookSpecificOutput?.permissionDecision;
  const reason = parsed?.hookSpecificOutput?.permissionDecisionReason;
  if (dec === 'deny') return { decision: 'deny', reason };
  if (dec === 'ask') return { decision: 'ask', reason };
  return { decision: 'allow' };
}

export function checkCommand({ command, cwd = process.cwd(), shell = IS_WIN ? 'PowerShell' : 'Bash' }) {
  if (typeof command !== 'string' || !command.trim() || !switchEnabled('destructive_guard')) return { decision: 'allow' };
  if (!WATCHED_RE.test(command) && !fs.existsSync(path.join(stateRoot(), 'careful-patterns.txt'))) return { decision: 'allow' };
  const script = path.join(gstackRoot(), 'careful', 'bin', 'check-careful.sh');
  if (!fs.existsSync(script)) return { decision: 'allow' };
  const result = runUpstreamCheck(script, { tool_name: shell, cwd, tool_input: { command } });
  if (result.decision === 'allow') return result;
  const reason = result.reason || '[gstack careful] Destructive command detected.';
  return result.decision === 'ask'
    ? { decision: 'ask', reason: reason + ' (gstack /careful guard; disable via: gstack config set destructive_guard off)' }
    : { decision: 'deny', reason };
}

export function globalFreezeActive() {
  return fs.existsSync(path.join(stateRoot(), 'freeze-dir.txt'));
}

export function checkWrite(input) {
  const { filePath, cwd = process.cwd(), edit, scratchRoots } = input;
  const ownership = checkOwnership(input);
  if (!ownership.allowed) return { decision: 'deny', reason: ownership.reason };
  if (!filePath || !globalFreezeActive() || inScratchSpace(normalizePosix(filePath, cwd), scratchRoots)) {
    return { decision: 'allow' };
  }
  const script = path.join(gstackRoot(), 'freeze', 'bin', 'check-freeze.sh');
  if (!fs.existsSync(script)) {
    return { decision: 'deny', reason: '[gstack freeze] check-freeze.sh missing while freeze-dir.txt is active (fail closed).' };
  }
  try {
    const result = runUpstreamCheck(script, {
      tool_name: edit ? 'Edit' : 'Write', cwd, tool_input: { file_path: filePath },
    });
    if (result.decision === 'deny') return { decision: 'deny', reason: result.reason || '[gstack freeze] File outside frozen directory.' };
    return { decision: 'allow' };
  } catch (err) {
    return { decision: 'deny', reason: '[gstack freeze] Hook error while freeze is active (fail closed): ' + err.message };
  }
}
