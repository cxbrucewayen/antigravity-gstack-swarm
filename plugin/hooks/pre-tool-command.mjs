#!/usr/bin/env node
import { core } from './lib-paths.mjs';
import { runHook } from './io.mjs';

await runHook(payload => core.checkCommand({
  command: payload?.toolCall?.args?.CommandLine,
  cwd: payload?.cwd || process.cwd(),
}), err => ({
  decision: 'ask',
  reason: `[gstack careful] Could not parse command payload (${err.message}). Approve only if safe.`,
}));
