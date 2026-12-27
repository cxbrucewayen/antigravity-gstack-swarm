import { isLocalhostUrl, summarizeEnv } from './gate.mjs';
import { verifySealedIntegrity } from './design.mjs';

function assertEnvironment(envName) {
  if (!['local', 'server'].includes(envName)) throw new Error('Specify --env local or --env server.');
}

function requireSealed(matrix, envName) {
  assertEnvironment(envName);
  const integrity = verifySealedIntegrity(matrix);
  if (!integrity.ok) throw new Error(integrity.reason);
}

export function startEnvironment(matrix, envName, { url, deployId = null, allowLocalRehearsal = false }) {
  requireSealed(matrix, envName);
  if (!url?.trim()) throw new Error('A target URL is required.');
  if (envName === 'server' && !allowLocalRehearsal && isLocalhostUrl(url)) {
    throw new Error(
      `SERVER_URL_REJECTED: "${url}" points to localhost/127.0.0.1. "--env server" MUST test the real deployed server URL from 0!`
    );
  }

  // Archive previous run snapshot if any case was executed
  matrix.history = Array.isArray(matrix.history) ? matrix.history : [];
  const prevSum = summarizeEnv(matrix, envName);
  if (prevSum.counts.untested < prevSum.counts.total) {
    matrix.history.push({
      env: envName,
      archivedAt: new Date().toISOString(),
      targetUrl: matrix.environments?.[envName]?.targetUrl || null,
      deployId: matrix.environments?.[envName]?.deployId || null,
      counts: prevSum.counts,
    });
    if (matrix.history.length > 20) matrix.history = matrix.history.slice(-20);
  }

  // Reset 100% of cases in this environment to UNTESTED (enforces zero-base full test!)
  matrix.results[envName] = {};
  for (const c of matrix.cases) {
    matrix.results[envName][c.id] = { status: 'UNTESTED' };
  }
  matrix.environments = matrix.environments || {};
  matrix.environments[envName] = {
    targetUrl: url,
    deployId,
    allowLocalRehearsal,
    startedAt: new Date().toISOString(),
  };
}

export function recordResults(matrix, envName, entries) {
  requireSealed(matrix, envName);
  if (!Array.isArray(entries) || !entries.length) {
    throw new Error('batch-record expects a non-empty JSON array of { id, status, evidence, actual }.');
  }
  const envMeta = matrix.environments?.[envName] || {};
  if (envName === 'server' && (!envMeta.targetUrl || (!envMeta.allowLocalRehearsal && isLocalhostUrl(envMeta.targetUrl)))) {
    throw new Error(
      'SERVER_ENV_NOT_STARTED: Run "gstack test-matrix start-env --env server --url <REMOTE_SERVER_URL>" before recording server results.'
    );
  }

  const validIds = new Set(matrix.cases.map((c) => c.id));
  const updates = {};

  for (const item of entries) {
    const id = String(item.id || '').trim().toUpperCase();
    const status = String(item.status || '').trim().toUpperCase();
    if (!validIds.has(id)) {
      throw new Error(`Unknown test case ID "${id}". Check "gstack test-matrix list".`);
    }
    if (!['PASS', 'FAIL', 'BLOCKED'].includes(status)) {
      throw new Error(`Invalid status "${status}" for ${id}. Expected PASS | FAIL | BLOCKED.`);
    }
    const evidence = String(item.evidence || '').trim();
    const actual = String(item.actual || '').trim();
    if (status === 'PASS' && !evidence) {
      throw new Error(`Case ${id} marked PASS requires non-empty --evidence (screenshot path, response, or DOM proof).`);
    }
    if ((status === 'FAIL' || status === 'BLOCKED') && !evidence && !actual) {
      throw new Error(`Case ${id} marked ${status} requires --actual or --evidence describing the failure.`);
    }
    updates[id] = {
      status,
      evidence: evidence || null,
      actual: actual || null,
      targetUrl: envMeta.targetUrl || null,
      testedAt: new Date().toISOString(),
    };
  }

  // Commit the batch only after every entry passes validation.
  matrix.results[envName] = { ...matrix.results[envName], ...updates };
}

export function invalidateResults(matrix, envName, { all, failedOnly, ids }) {
  assertEnvironment(envName);
  matrix.results[envName] = matrix.results[envName] || {};
  let count = 0;
  if (all) {
    for (const c of matrix.cases) {
      matrix.results[envName][c.id] = { status: 'UNTESTED' };
      count++;
    }
  } else if (failedOnly) {
    for (const c of matrix.cases) {
      const st = matrix.results[envName][c.id]?.status;
      if (st === 'FAIL' || st === 'BLOCKED') {
        matrix.results[envName][c.id] = { status: 'UNTESTED' };
        count++;
      }
    }
  } else if (ids) {
    const selected = String(ids)
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    for (const id of selected) {
      if (matrix.results[envName][id]) {
        matrix.results[envName][id] = { status: 'UNTESTED' };
        count++;
      }
    }
  } else {
    throw new Error('Pass --failed-only, --ids TC-001,TC-002, or --all.');
  }
  return count;
}
