import * as path from 'node:path';
import { baseShardRole, normalizeRole, roleKey, requireHost } from '../contracts/identity.mjs';
import { loadLedger } from '../swarm/ledger.mjs';
import { stateRoot } from '../paths.mjs';
import { lockStore, projectRule } from '../state/locks.mjs';

export function normalizePosix(p, baseDir = process.cwd()) {
  const resolved = path.resolve(baseDir, p).replace(/\\/g, '/');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function globToRegExp(globPattern, baseDir) {
  let g = globPattern.trim().replace(/\\/g, '/');
  if (!path.isAbsolute(g) && !/^[a-zA-Z]:\//.test(g)) {
    g = normalizePosix(path.join(baseDir, g));
  } else {
    g = normalizePosix(g);
  }
  if (g.endsWith('/')) g += '**';
  const escaped = g
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '___GLOBSTAR___')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/___GLOBSTAR___/g, '.*');
  return new RegExp(`^${escaped}$`);
}

const CODE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cs|c|cpp|h|hpp|vue|svelte|rb|php|swift)$/i;

function applyRule(rule, workerLabel, normFile, rawPath, baseDir) {
  const ruleBase = rule.cwd || baseDir;
  const denies = Array.isArray(rule.deny) ? rule.deny : [];
  for (const d of denies) {
    if (globToRegExp(d, ruleBase).test(normFile)) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Blocked: Swarm worker "@${workerLabel}" is forbidden from editing "${rawPath}" (matches deny "${d}"). Post on the swarm board to coordinate with the owning worker or @coordinator.`,
      };
    }
  }
  const allows = Array.isArray(rule.allow) ? rule.allow : [];
  if (allows.length > 0) {
    const matched = allows.some((a) => globToRegExp(a, ruleBase).test(normFile));
    if (!matched) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Blocked: "${rawPath}" is outside Swarm worker "@${workerLabel}"'s owned paths [${allows.join(', ')}]. Coordinate via @coordinator on the swarm board.`,
      };
    }
  }
  return { allowed: true };
}

export function inScratchSpace(file, roots = []) {
  return roots.some(root => root && file.startsWith(normalizePosix(root).replace(/\/+$/, '') + '/'));
}

/**
 * One normalized file per decision. host, sessionId, role and scratchRoots come from
 * the adapter, not the tool input. No host protocol or workflow parsing lives here.
 */
export function checkOwnership({ host, sessionId, role: suppliedRole, cwd, filePath, scratchRoots }) {
  requireHost(host);
  if (!filePath) return { allowed: true };
  const baseDir = cwd || process.cwd();
  const normFile = normalizePosix(filePath, baseDir);
  let role = normalizeRole(suppliedRole);
  // CLI session IDs differ from scheduler IDs. Bind inherited worker processes
  // to their live lease in addition to (not instead of) the native session rules.
  if (process.env.GSTACK_TEAM_TASK) {
    try {
      const ledger = loadLedger(baseDir);
      const task = ledger.tasks.find(item => item.id === process.env.GSTACK_TEAM_TASK);
      const owner = task?.assignee;
      if (process.env.GSTACK_TEAM_ACCESS !== 'write' || task?.reviewId || owner?.host !== host ||
          owner.sessionId !== process.env.GSTACK_TEAM_SESSION || Date.parse(owner.leaseUntil) <= Date.now() ||
          !task.allowPaths.length) return { allowed: false, reason: 'Read-only or expired team task.' };
      const scope = applyRule({ allow: task.allowPaths, deny: task.denyPaths }, task.id, normFile, filePath, ledger.projectRoot);
      if (!scope.allowed) return scope;
      const builtIn = builtInRule(owner.role, normFile, filePath);
      if (!builtIn.allowed) return builtIn;
      const project = projectRule(ledger.projectRoot, owner.role, baseShardRole(owner.role));
      if (project) {
        const scoped = applyRule(project, owner.role, normFile, filePath, ledger.projectRoot);
        if (!scoped.allowed) return scoped;
      }
      role ||= owner.role;
    } catch (error) {
      return { allowed: false, reason: 'Invalid team scope: ' + error.message };
    }
  }
  if (/\/\.gstack\/swarm-ledger\.json(?:\.|$)/i.test(normFile)) {
    return { allowed: false, reason: 'Use gstack swarm commands to update the shared ledger.' };
  }
  // Scratch roots and explicit allowlists never bypass the QA ledger invariant.
  if (role && isQaExecutor(role) && /\/\.gstack\/qa-matrix\.json$/i.test(normFile)) {
    return {
      allowed: false,
      reason: `[gstack-swarm-lock] QA Matrix Tamper Guard: "@${role}" cannot directly edit ".gstack/qa-matrix.json" (prevents deleting or weakening test cases). Record outcomes via CLI: gstack test-matrix record --env <local|server> --id <TC-ID> --status PASS|FAIL --evidence "..."`,
    };
  }

  if (inScratchSpace(normFile, [stateRoot()]) || inScratchSpace(normFile, scratchRoots)) {
    return { allowed: true };
  }
  const store = lockStore(host);
  const keys = [];
  if (sessionId) keys.push(sessionId);
  if (role) keys.push(roleKey(role));
  for (const key of keys) {
    const frozen = store.frozenDir(key);
    if (!frozen) continue;
    const dir = normalizePosix(frozen, baseDir).replace(/\/+$/, '');
    if (dir && normFile !== dir && !normFile.startsWith(dir + '/')) {
      const selector = key === sessionId ? '--session ' + key : '--role ' + role;
      const scope = host === 'agy' ? '' : ' --host ' + host;
      return {
        allowed: false,
        reason: `[gstack session-freeze] Blocked: "${filePath}" is outside this session's frozen directory "${dir}". Run "gstack swarm-lock unfreeze-session${scope} ${selector}" when done.`,
      };
    }
  }

  try {
    if (sessionId) {
      const ledger = loadLedger(baseDir);
      for (const task of ledger.tasks) {
        const owner = task.assignee;
        if (owner?.host !== host || owner.sessionId !== sessionId || Date.parse(owner.leaseUntil) <= Date.now()) continue;
        const scope = { allow: task.allowPaths, deny: task.denyPaths };
        const decision = applyRule(scope, task.id, normFile, filePath, ledger.projectRoot);
        if (!decision.allowed) return decision;
      }
    }
    for (const key of keys) {
      const rule = store.load(key);
      if (rule) return applyRule(rule, rule.worker || key, normFile, filePath, baseDir);
    }
    if (!role) return { allowed: true };
    const rule = projectRule(baseDir, role, baseShardRole(role));
    if (rule) return applyRule(rule, role, normFile, filePath, baseDir);
  } catch (err) {
    return { allowed: false, reason: '[gstack-swarm-lock] ' + err.message };
  }
  return builtInRule(role, normFile, filePath);
}

function isQaExecutor(role) {
  return role.startsWith('qa-') || role.startsWith('prod-tester');
}

function builtInRule(role, normFile, filePath) {
  const baseRole = baseShardRole(role);
  if (baseRole === 'pm-ceo' || role.startsWith('pm-')) {
    if (CODE_EXT_RE.test(normFile)) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Zero-Trust Role Guard: "@${role}" is a Product/CEO role and cannot edit implementation code ("${filePath}"). Write PRD/Specs only and hand off to @architect / @dev.`,
      };
    }
  } else if (baseRole === 'test-designer' || role.startsWith('test-designer')) {
    const allowedDesignerPath =
      /\/\.gstack\//i.test(normFile) || /\/docs\/qa\//i.test(normFile) || /test-plan\.md$/i.test(normFile);
    if (!allowedDesignerPath) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Zero-Trust Test Designer Guard: "@${role}" owns test design artifacts (.gstack/qa-matrix.json and docs/qa/**) only and cannot edit "${filePath}".`,
      };
    }
  } else if (isQaExecutor(role) || baseRole === 'reviewer-cso' || role.startsWith('reviewer')) {
    if (/\/(src|app|server|client|components|pages|controllers|services|models)\//i.test(normFile) && !/\.(test|spec)\./i.test(normFile)) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Zero-Trust Verifier Guard: "@${role}" is a Verifier and must not directly edit product source "${filePath}" (prevents two-worker file collision). Report the defect on the board and @mention the owning developer or @debugger!`,
      };
    }
  }

  return { allowed: true };
}
