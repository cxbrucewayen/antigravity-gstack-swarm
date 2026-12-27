import * as fs from 'node:fs';
import * as path from 'node:path';
import { defaultMatrixPath, loadMatrix } from './files.mjs';
import { verifySealedIntegrity } from './design.mjs';

const LOCALHOST_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|\.local)$/i;

export function normalizeEnvName(rawEnv) {
  const e = String(rawEnv || 'local').trim().toLowerCase();
  if (e === 'prod' || e === 'production' || e === 'staging' || e === 'remote' || e === 'server') {
    return 'server';
  }
  if (e === 'both' || e === 'all') return 'both';
  if (e === 'local' || e === 'dev') return 'local';
  throw new Error(`Invalid --env "${rawEnv}". Expected: local | server | both.`);
}

export function isLocalhostUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return true;
  const trimmed = rawUrl.trim();
  try {
    const u = new URL(trimmed);
    return LOCALHOST_HOST_RE.test(u.hostname);
  } catch {
    return /(?:^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|::1)(?::|\/|$)/i.test(trimmed);
  }
}

export function summarizeEnv(matrix, envName) {
  const cases = matrix.cases || [];
  const envMap = matrix.results?.[envName] || {};
  const counts = { total: cases.length, pass: 0, fail: 0, blocked: 0, untested: 0 };
  const untestedIds = [];
  const failedIds = [];
  const blockedIds = [];
  const missingEvidenceIds = [];

  for (const c of cases) {
    const entry = envMap[c.id];
    const st = entry?.status || 'UNTESTED';
    if (st === 'PASS') {
      counts.pass++;
      if (!entry?.evidence || !String(entry.evidence).trim()) {
        missingEvidenceIds.push(c.id);
      }
    } else if (st === 'FAIL') {
      counts.fail++;
      failedIds.push(c.id);
    } else if (st === 'BLOCKED') {
      counts.blocked++;
      blockedIds.push(c.id);
    } else {
      counts.untested++;
      untestedIds.push(c.id);
    }
  }
  return { env: envName, counts, untestedIds, failedIds, blockedIds, missingEvidenceIds };
}

export function evaluateMatrixGate(cwd, targetEnv = 'local', customMatrixPath = null) {
  const matrixFile = customMatrixPath ? path.resolve(customMatrixPath) : defaultMatrixPath(cwd);
  if (!fs.existsSync(matrixFile)) {
    return {
      ok: false,
      reason: `Missing QA matrix at "${matrixFile}". @test-designer must generate and seal .gstack/qa-matrix.json first.`,
    };
  }
  let matrix;
  try {
    matrix = loadMatrix(matrixFile);
  } catch (err) {
    return { ok: false, reason: `Corrupt JSON in "${matrixFile}": ${err.message}` };
  }

  const integrity = verifySealedIntegrity(matrix);
  if (!integrity.ok) return integrity;

  const normEnv = normalizeEnvName(targetEnv);
  const envsToCheck = normEnv === 'both' ? ['local', 'server'] : [normEnv];
  const problems = [];

  for (const e of envsToCheck) {
    const envMeta = matrix.environments?.[e] || {};
    if (e === 'server') {
      if (!envMeta.targetUrl) {
        problems.push(
          '[server] Server environment has not been initialized with a live URL. Run: gstack test-matrix start-env --env server --url <HTTPS_SERVER_URL>'
        );
      } else if (!envMeta.allowLocalRehearsal && isLocalhostUrl(envMeta.targetUrl)) {
        problems.push(
          `[server] Invalid server URL "${envMeta.targetUrl}": server verification MUST run against the deployed remote host, never localhost/127.0.0.1!`
        );
      }
    }

    const sum = summarizeEnv(matrix, e);
    if (sum.failedIds.length > 0) {
      problems.push(`[${e}] ${sum.failedIds.length} FAILED case(s): ${sum.failedIds.join(', ')}`);
    }
    if (sum.blockedIds.length > 0) {
      problems.push(`[${e}] ${sum.blockedIds.length} BLOCKED case(s): ${sum.blockedIds.join(', ')}`);
    }
    if (sum.untestedIds.length > 0) {
      const preview = sum.untestedIds.slice(0, 12).join(', ') + (sum.untestedIds.length > 12 ? ', ...' : '');
      problems.push(
        `[${e}] ${sum.untestedIds.length}/${sum.counts.total} UNTESTED case(s) remaining (${preview}) — zero skipping allowed!`
      );
    }
    if (sum.missingEvidenceIds.length > 0) {
      problems.push(`[${e}] Missing evidence on PASS case(s): ${sum.missingEvidenceIds.join(', ')}`);
    }
  }

  if (problems.length > 0) {
    return { ok: false, reason: problems.join(' | '), matrix };
  }
  return { ok: true, matrix };
}
