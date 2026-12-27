#!/usr/bin/env node
/**
 * Cross-platform universal `gstack` CLI dispatcher (Windows PowerShell/CMD + macOS + Linux).
 * Dynamically locates `~/.gemini/gstack`, Bun, and Git Bash without hardcoded user paths.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IS_WIN, gstackRoot, stateRoot, resolveBash, resolveBun, buildCleanEnv, toMsysPath } from '../core/paths.mjs';

const GSTACK_ROOT = gstackRoot();
// Source invocations should exercise this checkout, not an unrelated installed swarm version.
// A native skill can pin its own phase-1 commands while sharing an extended upstream runtime.
const SWARM_BIN = process.env.GSTACK_SWARM_BIN ||
  (process.env.GSTACK_ROOT ? path.join(GSTACK_ROOT, 'bin') : fileURLToPath(new URL('.', import.meta.url)));
const EXE = IS_WIN ? '.exe' : '';

const args = process.argv.slice(2);
if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
  console.log(`gstack (Antigravity Full Runtime & Swarm Edition)
Root: ${GSTACK_ROOT}

Core compiled binaries:
  gstack browse <cmd> [args...]        Headless/headed Chromium daemon (~100ms/op)
  gstack design <cmd> [args...]        Visual mockup & comparison board server
  gstack make-pdf <md> [args...]       Offline Markdown + Mermaid/Excalidraw -> PDF/HTML/DOCX
  gstack cso [args...]                 Native Chief Security Officer static/runtime auditor

Safety & Swarm hardware locks:
  gstack freeze set <dir>              Global directory edit lock (enforced by PreToolUse hook)
  gstack unfreeze                      Remove global directory edit lock
  gstack swarm-lock <subcmd>           Zero-trust per-worker /swarm file lock & session freeze
  gstack swarm <subcmd>                Task ledger, mixed-host teams & 9-expert reviews
  gstack test-matrix <subcmd>          Exhaustive UI/button test ledger & dual-env (local + server) gate

Engineering & Ledger CLIs (170+ tools in bin/):
  gstack doctor | paths | config | wtree | gate-diff | diff-scope | state-matrix
  gstack evidence | review-log | review-read | learnings-log | learnings-search
  gstack flaky | pregate | ship-preflight | ship-receipt | ship-queue | pr-wait
  gstack review-bots | issue-guard | egress | context-bill | decision-trail
  gstack worktree-audit | factory-scorecard | clean | skill-route | skill-contract
  gstack slop-diff [base]`);
  process.exit(0);
}

const sub = args[0];
const rest = args.slice(1);
const BASH_BIN = resolveBash();
const BUN_BIN = resolveBun();
const BUN_CFG = IS_WIN ? 'NUL' : '/dev/null';

function run(bin, binArgs, extraEnv = {}) {
  const r = spawnSync(bin, binArgs, { stdio: 'inherit', env: buildCleanEnv(extraEnv) });
  if (r.error) {
    console.error(`gstack spawn error (${bin}): ${r.error.message}`);
    process.exit(1);
  }
  if (r.signal) process.exit(128 + (os.constants.signals[r.signal] || 0));
  process.exit(r.status ?? 1);
}

if (sub === 'browse') run(path.join(GSTACK_ROOT, 'browse', 'dist', `browse${EXE}`), rest);
if (sub === 'find-browse') run(path.join(GSTACK_ROOT, 'browse', 'dist', `find-browse${EXE}`), rest);
if (sub === 'design') run(path.join(GSTACK_ROOT, 'design', 'dist', `design${EXE}`), rest);
if (sub === 'make-pdf' || sub === 'pdf') run(path.join(GSTACK_ROOT, 'make-pdf', 'dist', `pdf${EXE}`), rest);
if (sub === 'cso') {
  const csoBin = path.join(GSTACK_ROOT, 'bin', `gstack-cso-launcher${EXE}`);
  if (fs.existsSync(csoBin)) run(csoBin, rest);
  console.error(`gstack cso: native helper not built at ${csoBin}`);
  process.exit(1);
}
if (sub === 'slop-diff') run(BUN_BIN, ['--no-env-file', `--config=${BUN_CFG}`, path.join(GSTACK_ROOT, 'scripts', 'slop-diff.ts'), ...rest]);
if (sub === 'swarm-lock') run(process.execPath, [path.join(SWARM_BIN, 'gstack-swarm-lock.mjs'), ...rest]);
if (sub === 'swarm') run(process.execPath, [path.join(SWARM_BIN, 'gstack-swarm.mjs'), ...rest]);
if (sub === 'test-matrix' || sub === 'qa-matrix') run(process.execPath, [path.join(SWARM_BIN, 'gstack-test-matrix.mjs'), ...rest]);
if (sub === 'freeze') {
  const action = rest[0] === 'set' ? ['set', rest[1] || process.cwd()] : rest;
  run(BASH_BIN, [toMsysPath(path.join(GSTACK_ROOT, 'freeze', 'bin', 'freeze-state.sh')), ...action]);
}
if (sub === 'unfreeze') {
  const freezeFile = path.join(stateRoot(), 'freeze-dir.txt');
  if (fs.existsSync(freezeFile)) fs.unlinkSync(freezeFile);
  console.log('UNFROZEN: removed freeze-dir.txt');
  process.exit(0);
}

const candidates = [
  path.join(GSTACK_ROOT, 'bin', sub.startsWith('gstack-') ? sub : `gstack-${sub}`),
  path.join(GSTACK_ROOT, 'bin', sub),
  path.join(GSTACK_ROOT, 'bin', `${sub.startsWith('gstack-') ? sub : `gstack-${sub}`}.ts`),
  path.join(GSTACK_ROOT, 'bin', `${sub.startsWith('gstack-') ? sub : `gstack-${sub}`}.sh`),
];

const target = candidates.find(c => fs.existsSync(c) && fs.statSync(c).isFile());
if (!target) {
  console.error(`gstack: unknown subcommand "${sub}". Run "gstack --help" to list commands.`);
  process.exit(2);
}

if (fs.existsSync(`${target}${EXE}`)) run(`${target}${EXE}`, rest);

const head = fs.readFileSync(target, 'utf8').slice(0, 200);
if (target.endsWith('.ts') || /^#!.*bun\b/.test(head)) {
  run(BUN_BIN, ['--no-env-file', `--config=${BUN_CFG}`, target, ...rest]);
} else if (target.endsWith('.py') || /^#!.*python/.test(head)) {
  run(IS_WIN ? 'python' : 'python3', [target, ...rest]);
} else {
  run(BASH_BIN, [toMsysPath(target), ...rest]);
}
