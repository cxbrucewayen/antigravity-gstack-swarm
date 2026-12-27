// A transaction consists of verified regular-file changes. Journal entries use logical
// package names, never absolute destination paths from the backup.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
export const hash = bytes => bytes === null ? null : createHash('sha256').update(bytes).digest('hex');

export function contents(file) {
  const info = stat(file);
  if (!info) return null;
  if (!info.isFile()) throw new Error('Preserving linked or non-file target: ' + file);
  return fs.readFileSync(file);
}

export function change(file, key, data, root = path.dirname(file)) {
  const before = contents(file);
  const after = data === null ? null : Buffer.from(data);
  return { file, key, root, before, after, mode: stat(file)?.mode & 0o777 };
}

function write(item, reverse = false) {
  const { file, root, mode } = item;
  const value = reverse ? item.before : item.after;
  if (hash(contents(file)) !== hash(reverse ? item.after : item.before)) throw new Error('Changed during installation: ' + file);
  if (value === null) {
    fs.unlinkSync(file);
    for (let dir = path.dirname(file); dir !== root && dir !== path.dirname(dir); dir = path.dirname(dir)) {
      try { fs.rmdirSync(dir); } catch { break; } // Never remove a nonempty directory.
    }
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.new-' + randomUUID();
  try {
    fs.writeFileSync(tmp, value, { flag: 'wx', mode: mode || 0o600 });
    if (hash(contents(tmp)) !== hash(value)) throw new Error('Verification failed: ' + file);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function publish(changes) {
  const done = [];
  try {
    for (const item of changes) {
      write(item);
      done.push(item);
    }
  } catch (error) {
    const failures = [];
    for (const item of done.reverse()) {
      try { write(item, true); } catch (failure) { failures.push(failure.message); }
    }
    if (failures.length) throw new Error(error.message + '; partial rollback: ' + failures.join('; '));
    throw error;
  }
}

function journal(layout) {
  const base = layout.plugin ? path.dirname(layout.plugin) : path.dirname(layout.agents);
  return path.join(base, '.gstack-swarm-' + layout.host + '-rollback.json');
}

function withLocks(layouts, fn) {
  const locks = [];
  try {
    for (const layout of layouts) {
      for (const root of [layout.plugin, layout.overlay, layout.skills, layout.agents, path.dirname(journal(layout))].filter(Boolean)) {
        const info = stat(root);
        if (info && !info.isDirectory()) throw new Error('Preserving linked installation root: ' + root);
      }
    }
    for (const lock of layouts.map(l => journal(l) + '.lock').sort()) {
      fs.mkdirSync(path.dirname(lock), { recursive: true });
      fs.closeSync(fs.openSync(lock, 'wx'));
      locks.push(lock);
    }
    return fn();
  } finally {
    for (const lock of locks) fs.unlinkSync(lock);
  }
}

export function commitPackages(layouts, prepare) {
  withLocks(layouts, () => {
    const changes = [], backups = [];
    for (const layout of layouts) {
      const items = prepare(layout).filter(item => hash(item.before) !== hash(item.after));
      if (!items.length) continue;
      const entries = items.map(({ key, before, after, mode }) => ({
        key, before: before?.toString('base64') ?? null, expected: hash(after), mode,
      }));
      const json = JSON.stringify({ version: 1, host: layout.host, entries }) + '\n';
      backups.push(change(journal(layout), 'backup', json));
      changes.push(...items);
    }
    // A no-op reinstall preserves the previous restore point.
    publish([...changes, ...backups]);
  });
}

export function restorePackages(layouts, resolve) {
  withLocks(layouts, () => {
    const backups = [], changes = [];
    for (const layout of layouts) {
      const backup = change(journal(layout), 'backup', null);
      if (!backup.before) throw new Error('No rollback available for ' + layout.host);
      const record = JSON.parse(backup.before);
      if (record.version !== 1 || record.host !== layout.host || !Array.isArray(record.entries)) throw new Error('Invalid rollback record.');
      const seen = new Set();
      for (const entry of record.entries) {
        const { file, root } = resolve(layout, entry.key);
        if (seen.has(file)) throw new Error('Duplicate rollback path.');
        seen.add(file);
        const previous = entry.before === null ? null : Buffer.from(entry.before, 'base64');
        const item = change(file, entry.key, previous, root);
        if (hash(item.before) !== entry.expected) throw new Error('Preserving modified rollback target: ' + file);
        if (entry.mode && !item.mode) item.mode = entry.mode & 0o777;
        changes.push(item);
      }
      backups.push(backup);
    }
    publish([...changes, ...backups]);
  });
}
