import * as fs from 'node:fs';
import * as path from 'node:path';
import { stateRoot } from '../paths.mjs';

const OFF = ['off', 'no', 'false', '0'];
const ON = ['on', 'yes', 'true', '1'];

/**
 * One switch, same answer on every host: the env var wins, then `<configKey>: off` in
 * ~/.gstack/config.yaml (what `gstack config set <key> off` writes), default on.
 * Keys: destructive_guard / GSTACK_DESTRUCTIVE_GUARD, skill_routing / GSTACK_SKILL_ROUTING,
 * skill_contracts / GSTACK_SKILL_CONTRACTS.
 */
export function switchEnabled(configKey, envVar = 'GSTACK_' + configKey.toUpperCase()) {
  const envVal = (process.env[envVar] || '').trim().toLowerCase();
  if (OFF.includes(envVal)) return false;
  if (ON.includes(envVal)) return true;
  try {
    const cfg = fs.readFileSync(path.join(stateRoot(), 'config.yaml'), 'utf8');
    const m = new RegExp(`^${configKey}:\\s*(\\S+)`, 'm').exec(cfg);
    if (m && OFF.includes(m[1].toLowerCase())) return false;
  } catch { /* default is on */ }
  return true;
}
