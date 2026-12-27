import * as crypto from 'node:crypto';

export const VALID_CATEGORIES = new Set([
  'happy',
  'validation_empty_error',
  'ui_states',
  'auth_permission',
  'deploy_parity',
]);

export const REQUIRED_BASE_CATEGORIES = ['happy', 'validation_empty_error', 'ui_states', 'deploy_parity'];

export function computeDesignHash(cases) {
  const canonical = (Array.isArray(cases) ? cases : []).map((c) => ({
    id: String(c.id || '').trim(),
    surface: String(c.surface || '').trim(),
    element: String(c.element || '').trim(),
    title: String(c.title || '').trim(),
    category: String(c.category || '').trim(),
    steps: Array.isArray(c.steps) ? c.steps.map((s) => String(s).trim()) : String(c.steps || '').trim(),
    expected: String(c.expected || '').trim(),
  }));
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function validateMatrixCases(cases, { allowPartialCategories = false } = {}) {
  const errors = [];
  if (!Array.isArray(cases) || cases.length === 0) {
    errors.push('Matrix "cases" must be a non-empty array of test cases.');
    return { ok: false, errors };
  }

  const seenIds = new Set();
  const seenCategories = new Set();

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const label = c?.id || `index[${i}]`;
    if (!c || typeof c !== 'object') {
      errors.push(`Case ${label} must be an object.`);
      continue;
    }
    const id = String(c.id || '').trim();
    if (!/^TC-\d{3,}$/i.test(id)) {
      errors.push(`Case "${label}" must have an ID matching TC-001, TC-002, ...`);
    } else if (seenIds.has(id.toUpperCase())) {
      errors.push(`Duplicate test case ID "${id}".`);
    } else {
      seenIds.add(id.toUpperCase());
    }

    for (const field of ['surface', 'element', 'title', 'expected']) {
      if (typeof c[field] !== 'string' || !c[field].trim()) {
        errors.push(`Case "${label}" is missing required non-empty string field "${field}".`);
      }
    }

    const hasSteps =
      (Array.isArray(c.steps) && c.steps.length > 0 && c.steps.every((s) => typeof s === 'string' && s.trim())) ||
      (typeof c.steps === 'string' && c.steps.trim().length > 0);
    if (!hasSteps) {
      errors.push(`Case "${label}" must define non-empty "steps" (array of strings or string).`);
    }

    const cat = String(c.category || '').trim();
    if (!VALID_CATEGORIES.has(cat)) {
      errors.push(
        `Case "${label}" has invalid category "${cat}". Allowed: ${Array.from(VALID_CATEGORIES).join(', ')}.`
      );
    } else {
      seenCategories.add(cat);
    }
  }

  if (!allowPartialCategories) {
    for (const reqCat of REQUIRED_BASE_CATEGORIES) {
      if (!seenCategories.has(reqCat)) {
        errors.push(
          `Exhaustive coverage incomplete: missing mandatory category "${reqCat}". Every matrix must cover happy, validation_empty_error, ui_states, and deploy_parity.`
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function verifySealedIntegrity(matrix) {
  if (!matrix || typeof matrix !== 'object') {
    return { ok: false, reason: 'Matrix JSON is empty or invalid.' };
  }
  if (!matrix.sealed || !matrix.designHash) {
    return {
      ok: false,
      reason: 'Matrix is not sealed yet. Run "gstack test-matrix seal" after finalizing test cases.',
    };
  }
  const actualHash = computeDesignHash(matrix.cases);
  if (actualHash !== matrix.designHash) {
    return {
      ok: false,
      reason: `MATRIX_TAMPERED: Test case definitions do not match sealed designHash (expected ${matrix.designHash.slice(0, 12)}..., got ${actualHash.slice(0, 12)}...). Deleting or modifying test cases without @test-designer re-sealing is forbidden.`,
    };
  }
  const caseCheck = validateMatrixCases(matrix.cases, {
    allowPartialCategories: Boolean(matrix.allowPartialCategories),
  });
  if (!caseCheck.ok) {
    return { ok: false, reason: caseCheck.errors.join(' ') };
  }
  return { ok: true };
}

// Resealing invalidates changed cases in both environments, but preserves unchanged evidence.
export function sealMatrix(matrix) {
  const check = validateMatrixCases(matrix.cases, { allowPartialCategories: Boolean(matrix.allowPartialCategories) });
  if (!check.ok) return check;
  const prevCaseHashes = matrix._caseHashes || {};
  const nextCaseHashes = {};
  matrix.results = matrix.results || { local: {}, server: {} };
  matrix.results.local = matrix.results.local || {};
  matrix.results.server = matrix.results.server || {};

  const validIds = new Set();
  for (const c of matrix.cases) {
    c.id = c.id.trim().toUpperCase();
    validIds.add(c.id);
    const h = computeDesignHash([c]);
    nextCaseHashes[c.id] = h;
    const changed = prevCaseHashes[c.id] && prevCaseHashes[c.id] !== h;
    if (!matrix.results.local[c.id] || changed) {
      matrix.results.local[c.id] = { status: 'UNTESTED' };
    }
    if (!matrix.results.server[c.id] || changed) {
      matrix.results.server[c.id] = { status: 'UNTESTED' };
    }
  }

  // Prune orphan result keys if designer removed obsolete draft cases before sealing
  for (const envKey of ['local', 'server']) {
    for (const k of Object.keys(matrix.results[envKey])) {
      if (!validIds.has(k)) delete matrix.results[envKey][k];
    }
  }

  matrix._caseHashes = nextCaseHashes;
  matrix.designHash = computeDesignHash(matrix.cases);
  matrix.sealed = true;
  matrix.sealedAt = new Date().toISOString();
  matrix.environments = matrix.environments || { local: {}, server: {} };
  return { ok: true };
}
