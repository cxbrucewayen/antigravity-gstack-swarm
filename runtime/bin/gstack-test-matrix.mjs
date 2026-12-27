#!/usr/bin/env node
/**
 * gstack-test-matrix — Exhaustive Feature/Button Test Ledger & Dual-Environment (Local + Server) Gate.
 *
 * Enforces three structural guarantees:
 *   1. Separation of Design & Execution: `@test-designer` enumerates every UI button, form, state,
 *      workflow, and deployment parity check into `.gstack/qa-matrix.json` and seals it with a
 *      SHA-256 `designHash` (`gstack test-matrix seal`). Testers cannot delete or weaken cases.
 *   2. Zero-Skip Item-by-Item Execution: `@qa-tester` / `@prod-tester` must record PASS/FAIL with
 *      concrete evidence for EVERY `TC-xxx` (`UNTESTED === 0` required to pass `gate`).
 *   3. Server Zero-Base Re-Verification: `local` passes NEVER carry over to `server`. Every call to
 *      `start-env --env server --url <REMOTE_URL>` rejects `localhost`/`127.0.0.1` and resets 100%
 *      of `server` test cases back to `UNTESTED` so every deployment is tested from 0 on the server.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isMain, parseFlags } from './gstack-swarm-cli.mjs';
import {
  defaultMatrixPath, loadMatrix, saveMatrix, starterMatrix, sealMatrix, renderMarkdownPlan,
  verifySealedIntegrity, normalizeEnvName, startEnvironment, recordResults, invalidateResults,
  evaluateMatrixGate, summarizeEnv,
} from '../core/qa/index.mjs';

// Keep all v1 library imports working without executing the CLI.
export * from '../core/qa/index.mjs';

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const cwd = flags.cwd ? path.resolve(String(flags.cwd)) : process.cwd();
  const matrixFile = flags.matrix ? path.resolve(cwd, String(flags.matrix)) : defaultMatrixPath(cwd);

  try {
    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      console.log(`gstack test-matrix — Exhaustive Feature/Button Test Ledger & Dual-Env Gate

Designer commands (@test-designer):
  gstack test-matrix init --project <slug> [--force]
  gstack test-matrix seal [--markdown docs/qa/test-plan.md] [--allow-partial-categories]
  gstack test-matrix validate

Executor commands (@qa-tester on local | @prod-tester on server):
  gstack test-matrix start-env --env <local|server> --url <targetUrl> [--deploy-id <sha>]
  gstack test-matrix next --env <local|server> [--limit 10]
  gstack test-matrix list [--env <local|server>] [--status <UNTESTED|FAIL|PASS>]
  gstack test-matrix record --env <local|server> --id <TC-001> --status <PASS|FAIL|BLOCKED> --evidence "<proof>" [--actual "<bug>"]
  gstack test-matrix batch-record --env <local|server> (--json '<array>' | --file <path>)
  gstack test-matrix invalidate --env <local|server> (--ids TC-001,TC-002 | --failed-only | --all)
  gstack test-matrix status [--env <local|server|both>]
  gstack test-matrix gate --env <local|server|both>`);
      process.exit(0);
    }

    if (cmd === 'init') {
      if (fs.existsSync(matrixFile) && !flags.force) {
        console.error(`Matrix already exists at ${matrixFile} (pass --force to overwrite).`);
        process.exit(2);
      }
      const starter = starterMatrix({
        project: String(flags.project || path.basename(cwd)),
        localUrl: flags['local-url'] && String(flags['local-url']),
        serverUrl: flags['server-url'] && String(flags['server-url']),
      });
      saveMatrix(matrixFile, starter);
      console.log(`QA_MATRIX_INITIALIZED: ${matrixFile}`);
      process.exit(0);
    }

    if (cmd === 'seal') {
      const matrix = loadMatrix(matrixFile);
      if (flags['allow-partial-categories']) matrix.allowPartialCategories = true;
      const check = sealMatrix(matrix);
      if (!check.ok) {
        console.error(`QA_MATRIX_INVALID:\n  - ${check.errors.join('\n  - ')}`);
        process.exit(1);
      }

      saveMatrix(matrixFile, matrix);

      if (flags.markdown) {
        const mdPath = path.resolve(cwd, flags.markdown === true ? 'docs/qa/test-plan.md' : String(flags.markdown));
        fs.mkdirSync(path.dirname(mdPath), { recursive: true });
        fs.writeFileSync(mdPath, renderMarkdownPlan(matrix), 'utf8');
        console.log(`QA_PLAN_MARKDOWN_WRITTEN: ${mdPath}`);
      }
      console.log(`QA_MATRIX_SEALED: ${matrix.cases.length} cases | designHash=${matrix.designHash}`);
      process.exit(0);
    }

    if (cmd === 'validate') {
      const matrix = loadMatrix(matrixFile);
      const res = verifySealedIntegrity(matrix);
      if (!res.ok) {
        console.error(`QA_MATRIX_VALIDATION_FAILED: ${res.reason}`);
        process.exit(1);
      }
      console.log(`QA_MATRIX_VALID: ${matrix.cases.length} cases | designHash=${matrix.designHash}`);
      process.exit(0);
    }

    if (cmd === 'start-env') {
      const matrix = loadMatrix(matrixFile);
      const envName = normalizeEnvName(flags.env);
      if (envName === 'both') {
        console.error('start-env requires a single --env (local or server).');
        process.exit(2);
      }
      const url = String(flags.url || '').trim();
      if (!url) {
        console.error(`Usage: gstack test-matrix start-env --env ${envName} --url <targetUrl> [--deploy-id <id>]`);
        process.exit(2);
      }
      startEnvironment(matrix, envName, {
        url, deployId: flags['deploy-id'] ? String(flags['deploy-id']) : null,
        allowLocalRehearsal: Boolean(flags['allow-local-rehearsal']),
      });
      saveMatrix(matrixFile, matrix);
      console.log(
        `ENV_RESET_FROM_ZERO [${envName}]: url=${url} | ${matrix.cases.length} cases set to UNTESTED (0/${matrix.cases.length} executed)`
      );
      process.exit(0);
    }

    if (cmd === 'record' || cmd === 'batch-record') {
      const matrix = loadMatrix(matrixFile);
      const envName = normalizeEnvName(flags.env);
      if (envName === 'both') {
        console.error('record requires a specific --env (local or server).');
        process.exit(2);
      }
      let entries = [];
      if (cmd === 'record') {
        entries = [
          {
            id: flags.id,
            status: flags.status,
            evidence: flags.evidence,
            actual: flags.actual,
          },
        ];
      } else {
        const rawJson = flags.file
          ? fs.readFileSync(path.resolve(cwd, String(flags.file)), 'utf8')
          : String(flags.json || '');
        entries = JSON.parse(rawJson);
      }
      recordResults(matrix, envName, entries);
      saveMatrix(matrixFile, matrix);
      const sum = summarizeEnv(matrix, envName);
      console.log(
        `RECORDED [${envName}]: updated ${entries.length} case(s) -> PASS=${sum.counts.pass}/${sum.counts.total}, FAIL=${sum.counts.fail}, UNTESTED=${sum.counts.untested}`
      );
      process.exit(0);
    }

    if (cmd === 'invalidate') {
      const matrix = loadMatrix(matrixFile);
      const envName = normalizeEnvName(flags.env);
      const count = invalidateResults(matrix, envName, {
        all: flags.all, failedOnly: flags['failed-only'], ids: flags.ids,
      });
      saveMatrix(matrixFile, matrix);
      console.log(`INVALIDATED [${envName}]: ${count} case(s) reset to UNTESTED.`);
      process.exit(0);
    }

    if (cmd === 'next') {
      const matrix = loadMatrix(matrixFile);
      const envName = normalizeEnvName(flags.env || 'local');
      if (envName === 'both') throw new Error('Specify --env local or --env server.');
      const limit = Number(flags.limit || 10);
      const pending = matrix.cases.filter((c) => {
        const st = matrix.results?.[envName]?.[c.id]?.status || 'UNTESTED';
        return st === 'UNTESTED' || st === 'FAIL';
      });
      if (pending.length === 0) {
        console.log(`ALL_CLEAR [${envName}]: 0 untested or failed cases remaining.`);
        process.exit(0);
      }
      console.log(`NEXT_CASES [${envName}] (showing ${Math.min(limit, pending.length)} of ${pending.length} remaining):`);
      for (const c of pending.slice(0, limit)) {
        const st = matrix.results?.[envName]?.[c.id]?.status || 'UNTESTED';
        const stepsStr = Array.isArray(c.steps) ? c.steps.join(' -> ') : c.steps;
        console.log(`- [${st}] ${c.id} (${c.category}) | ${c.surface} :: ${c.element}\n    Title: ${c.title}\n    Steps: ${stepsStr}\n    Expected: ${c.expected}`);
      }
      process.exit(0);
    }

    if (cmd === 'list') {
      const matrix = loadMatrix(matrixFile);
      const filterStatus = flags.status ? String(flags.status).trim().toUpperCase() : null;
      const filterEnv = flags.env ? normalizeEnvName(flags.env) : 'both';
      for (const c of matrix.cases) {
        const loc = matrix.results?.local?.[c.id]?.status || 'UNTESTED';
        const srv = matrix.results?.server?.[c.id]?.status || 'UNTESTED';
        if (filterStatus) {
          const targetSt = filterEnv === 'server' ? srv : loc;
          if (targetSt !== filterStatus) continue;
        }
        console.log(`${c.id}\tlocal=${loc}\tserver=${srv}\t[${c.category}]\t${c.surface} :: ${c.element} — ${c.title}`);
      }
      process.exit(0);
    }

    if (cmd === 'status') {
      const matrix = loadMatrix(matrixFile);
      const normEnv = normalizeEnvName(flags.env || 'both');
      const envs = normEnv === 'both' ? ['local', 'server'] : [normEnv];
      for (const e of envs) {
        const sum = summarizeEnv(matrix, e);
        const url = matrix.environments?.[e]?.targetUrl || '(not set)';
        console.log(
          `STATUS [${e}] url=${url} | total=${sum.counts.total} pass=${sum.counts.pass} fail=${sum.counts.fail} blocked=${sum.counts.blocked} untested=${sum.counts.untested}`
        );
      }
      process.exit(0);
    }

    if (cmd === 'gate') {
      const normEnv = normalizeEnvName(flags.env || 'local');
      const res = evaluateMatrixGate(cwd, normEnv, matrixFile);
      if (!res.ok) {
        console.error(`GATE_STATUS: FAIL (${normEnv}) — ${res.reason}`);
        process.exit(1);
      }
      const envs = normEnv === 'both' ? ['local', 'server'] : [normEnv];
      const summaryParts = envs.map((e) => {
        const s = summarizeEnv(res.matrix, e);
        return `${e}=${s.counts.pass}/${s.counts.total} PASS (${res.matrix.environments?.[e]?.targetUrl || 'verified'})`;
      });
      console.log(`GATE_STATUS: PASS (${normEnv}) — ${summaryParts.join(' | ')}`);
      process.exit(0);
    }

    console.error(`Unknown test-matrix command "${cmd}". Run "gstack test-matrix --help".`);
    process.exit(2);
  } catch (err) {
    console.error(`test-matrix error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
