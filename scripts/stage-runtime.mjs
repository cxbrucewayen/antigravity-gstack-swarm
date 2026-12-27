#!/usr/bin/env node
/** Runtime overlay for the existing Antigravity installers. No checkout, shell, or host registration. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { copyRuntime, extendedInstall } from '../installer/runtime.mjs';

const [operation, runtime, plugin] = process.argv.slice(2);
if (!['check', 'copy', 'generator'].includes(operation) || !runtime || !plugin) {
  console.error('Usage: node scripts/stage-runtime.mjs check|copy|generator <runtime-dir> <plugin-dir>');
  process.exit(2);
}

// Some v1.1.0 installs have extra device / browser features despite the same version number.
// Never silently downgrade those during a Phase 1 install, even before the git update.
if (extendedInstall(runtime, plugin)) {
  console.error('Extended GStack installation detected (device team or browser daemon). Preserve it and compare the extensions before upgrading; see docs/phase-1.md.');
  process.exit(1);
}

if (operation === 'generator') {
  const hosts = path.join(runtime, 'hosts');
  fs.mkdirSync(hosts, { recursive: true });
  const file = path.join(hosts, 'agy.ts');
  if (!fs.lstatSync(hosts).isDirectory() || fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Preserving linked generator path.');
  }
  fs.copyFileSync(new URL('../runtime/hosts/agy.ts', import.meta.url), file);
}
if (operation === 'copy') copyRuntime(runtime, { agy: true });
