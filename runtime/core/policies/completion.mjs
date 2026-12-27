import * as fs from 'node:fs';
import * as path from 'node:path';
import { defaultMatrixPath, loadMatrix, verifySealedIntegrity, evaluateMatrixGate, summarizeEnv } from '../qa/index.mjs';
import { normalizeRole, requireHost, safeKey } from '../contracts/identity.mjs';
import { stateRoot } from '../paths.mjs';
import { switchEnabled } from '../state/settings.mjs';

/** Returns the SKILL_CONTRACT_UNMET reason for a finished turn, or '' when the contract is met. */
export function contractUnmet(loadedSkill, combinedText) {
  if (loadedSkill === 'gstack-investigate') {
    const ok = /(根因|Root\s*cause)/i.test(combinedText) && /(验证|Evidence|regression|回归测试)/i.test(combinedText);
    return ok ? '' : 'SKILL_CONTRACT_UNMET gstack-investigate: Before finishing, include explicit Root Cause (file:line), Hypothesis verification trail, and Regression Test execution evidence.';
  }
  if (loadedSkill === 'gstack-review') {
    const ok = /(Pre-Landing Review:|NO FINDINGS|Nothing to review|AUTO-FIXED|NEEDS INPUT)/i.test(combinedText);
    return ok ? '' : 'SKILL_CONTRACT_UNMET gstack-review: Missing structured Pre-Landing Review verdict (Pre-Landing Review: N issues / No issues found, plus Specialist Review summary when diff >= 50 lines).';
  }
  if (loadedSkill === 'gstack-qa') {
    const ok = /(Health Score|健康度|qa-report|Functional|Console)/i.test(combinedText);
    return ok ? '' : 'SKILL_CONTRACT_UNMET gstack-qa: Missing QA verification evidence and Health Score / contract test summary.';
  }
  return '';
}

/**
 * SKILL_CONTRACT_UNMET reason for `gstack-test-designer` / `gstack-qa-tester`, or '' when met.
 * `cwd` = project root the host reported ('' when it did not: then only the reported text is checked);
 * `role` = the worker's role (`prod-tester*` tests the server environment).
 */
export function matrixContractUnmet(loadedSkill, { cwd = '', combinedText = '', role = '' } = {}) {
  if (loadedSkill === 'gstack-test-designer') {
    if (!cwd) {
      return /QA_MATRIX_SEALED|qa-matrix\.json/i.test(combinedText) ? ''
        : 'SKILL_CONTRACT_UNMET gstack-test-designer: Confirm sealed .gstack/qa-matrix.json path and total test case count before finishing.';
    }
    const matrixFile = defaultMatrixPath(cwd);
    if (!fs.existsSync(matrixFile)) {
      return 'SKILL_CONTRACT_UNMET gstack-test-designer: ".gstack/qa-matrix.json" does not exist on disk. Enumerate all UI buttons, forms, states, and server parity checks, write .gstack/qa-matrix.json, and run "gstack test-matrix seal" before finishing.';
    }
    const integrity = verifySealedIntegrity(loadMatrix(matrixFile));
    return integrity.ok ? '' : `SKILL_CONTRACT_UNMET gstack-test-designer: ${integrity.reason}`;
  }
  if (loadedSkill === 'gstack-qa-tester') {
    const targetEnv = String(role).startsWith('prod-tester') || /QA_ENV:\s*(server|prod|staging)/i.test(combinedText) ? 'server' : 'local';
    if (!cwd) {
      return /QA_VERDICT:\s*(PASS|FAIL)/i.test(combinedText) ? ''
        : 'SKILL_CONTRACT_UNMET gstack-qa-tester: Include explicit "QA_VERDICT: PASS" (after 100% of TC-xxx pass) or "QA_VERDICT: FAIL" (with failing TC-xxx IDs).';
    }
    const matrixFile = defaultMatrixPath(cwd);
    if (!fs.existsSync(matrixFile)) {
      return 'SKILL_CONTRACT_UNMET gstack-qa-tester: Missing ".gstack/qa-matrix.json". Request @test-designer to generate and seal the test matrix first.';
    }
    if (/QA_VERDICT:\s*FAIL|VERDICT:\s*REVISE/i.test(combinedText)) {
      const sum = summarizeEnv(loadMatrix(matrixFile), targetEnv);
      return sum.counts.fail === 0 && sum.counts.blocked === 0
        ? `SKILL_CONTRACT_UNMET gstack-qa-tester (${targetEnv}): You reported QA_VERDICT: FAIL in text, but 0 failed cases are recorded in .gstack/qa-matrix.json. Record each failing TC-xxx via "gstack test-matrix record --env ${targetEnv} --id <TC-ID> --status FAIL --actual ..." first.`
        : '';
    }
    const gateRes = evaluateMatrixGate(cwd, targetEnv, matrixFile);
    return gateRes.ok ? '' : `SKILL_CONTRACT_UNMET gstack-qa-tester (${targetEnv} zero-skip gate): Cannot declare QA complete — ${gateRes.reason}`;
  }
  return '';
}

/** A host supplies one finished turn, never its native event or transcript. Return a reason once. */
export function completionReason({
  host, sessionId, role, cwd, skill, turnId, lastText = '', combinedText = lastText,
}) {
  requireHost(host);
  const last = lastText.trim();
  if (!skill || !last || /[?？]$/.test(last) || !switchEnabled('skill_contracts')) return '';
  if (/NEEDS_CONTEXT|NEEDS_INPUT|STATUS:\s*BLOCKED|\[escalate\]/i.test(combinedText)) return '';
  const recordFile = path.join(stateRoot(), 'skill-contracts', `${host}-${safeKey(sessionId || 'unknown')}.json`);
  const turnKey = `${turnId}:${skill}`;
  let record;
  try { record = JSON.parse(fs.readFileSync(recordFile, 'utf8')); } catch { record = {}; }
  if (record?.[turnKey]) return '';
  let reason = contractUnmet(skill, combinedText);
  if (skill === 'gstack-test-designer' || skill === 'gstack-qa-tester') {
    try {
      reason = matrixContractUnmet(skill, { cwd, combinedText, role: normalizeRole(role) || '' });
    } catch (err) {
      reason = `SKILL_CONTRACT_UNMET ${skill}: ${err.message}`;
    }
  }
  fs.mkdirSync(path.dirname(recordFile), { recursive: true });
  fs.writeFileSync(recordFile, JSON.stringify({ ...record, [turnKey]: reason ? 'blocked_once' : 'met' }, null, 2));
  return reason;
}
