import * as fs from 'node:fs';
import * as path from 'node:path';
import { requireHost, safeKey } from '../contracts/identity.mjs';
import { stateRoot } from '../paths.mjs';

// Keep the v1 Antigravity files in place. Even --all is local to a host.
export function lockStore(host) {
  requireHost(host);
  const root = host === 'agy' ? stateRoot() : path.join(stateRoot(), 'hosts', host);
  const locks = path.join(root, 'swarm-locks');
  const freezes = path.join(root, 'freeze-sessions');
  const lockFile = key => path.join(locks, safeKey(key) + '.json');
  const freezeFile = key => path.join(freezes, safeKey(key) + '.txt');

  function load(key) {
    const file = lockFile(key);
    if (!fs.existsSync(file)) return null;
    try {
      const rule = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new TypeError();
      return rule;
    } catch {
      throw new Error('Corrupt lock file ' + file + ' (fail closed).');
    }
  }

  return {
    load,
    save(record) {
      const file = lockFile(record.id);
      fs.mkdirSync(locks, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(record, null, 2));
      return file;
    },
    list() {
      return entries(locks, '.json').filter(f => !f.startsWith('.')).map(f => load(f.slice(0, -5))).filter(Boolean);
    },
    freeze(key, dir) {
      fs.mkdirSync(freezes, { recursive: true });
      fs.writeFileSync(freezeFile(key), path.resolve(dir) + '\n');
    },
    frozenDir(key) {
      const file = freezeFile(key);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null;
    },
    clear(key) { fs.rmSync(lockFile(key), { force: true }); },
    unfreeze(key) { fs.rmSync(freezeFile(key), { force: true }); },
    clearAll() { for (const name of entries(locks, '.json')) fs.unlinkSync(path.join(locks, name)); },
    unfreezeAll() { for (const name of entries(freezes, '.txt')) fs.unlinkSync(path.join(freezes, name)); },
  };
}

function entries(dir, suffix) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(suffix))
    .map(entry => entry.name);
}

export function projectRule(cwd, role, baseRole) {
  const file = path.join(cwd, '.gstack', 'swarm-ownership.json');
  if (!fs.existsSync(file)) return null;
  try {
    const table = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const key of [role, '@' + role, baseRole, '@' + baseRole]) {
      if (Object.hasOwn(table, key) && table[key]) return table[key];
    }
    return null;
  } catch {
    throw new Error('Corrupt ' + file + ' (fail closed).');
  }
}
