import * as fs from 'node:fs';
import * as path from 'node:path';
import { ledgerFile, emptyLedger, projectRoot, validateLedger } from './schema.mjs';

const LOCK_TIMEOUT_MS = 8000;
const STALE_LOCK_MS = 120000;
const EVENT_LIMIT = 1000;

function sleep(ms) {
  const buffer = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buffer), 0, 0, ms);
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.new-${process.pid}-${Math.random().toString(36).slice(2)}`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

function readJson(file) {
  if (!fs.existsSync(file)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Corrupt swarm ledger ${file}: ${error.message}`);
  }
}

function lockPath(file) {
  return `${file}.lock`;
}

function acquire(file, timeoutMs = LOCK_TIMEOUT_MS) {
  const lock = lockPath(file);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const started = Date.now();
  while (true) {
    try {
      const fd = fs.openSync(lock, 'wx');
      try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })); }
      catch (error) { release({ fd, lock }); throw error; }
      return { fd, lock };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const age = Date.now() - fs.statSync(lock).mtimeMs;
        if (age > STALE_LOCK_MS) {
          const pid = JSON.parse(fs.readFileSync(lock, 'utf8')).pid;
          if (Number.isSafeInteger(pid) && pid > 0) {
            try { process.kill(pid, 0); }
            catch (error) { if (error.code === 'ESRCH') fs.unlinkSync(lock); }
          }
        }
      } catch { /* another writer owns or removed the lock */ }
      if (Date.now() - started >= timeoutMs) throw new Error(`Timed out waiting for swarm ledger lock: ${lock}`);
      sleep(25);
    }
  }
}

function release(handle) {
  try { fs.closeSync(handle.fd); } catch { /* already closed */ }
  try { fs.unlinkSync(handle.lock); } catch { /* already removed */ }
}

export function loadLedger(cwd = process.cwd()) {
  const file = ledgerFile(cwd);
  const parsed = readJson(file);
  if (parsed === undefined) return emptyLedger(cwd);
  return validateLedger(parsed, cwd);
}

export function ensureLedger(cwd = process.cwd()) {
  const file = ledgerFile(cwd);
  const handle = acquire(file);
  try {
    if (!fs.existsSync(file)) atomicWrite(file, emptyLedger(cwd));
    else loadLedger(cwd);
  } finally { release(handle); }
  return file;
}

export function appendEvent(ledger, event) {
  ledger.events.push({
    id: `EVT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ...event,
  });
  if (ledger.events.length > EVENT_LIMIT) ledger.events.splice(0, ledger.events.length - EVENT_LIMIT);
}

export function transact(cwd, mutator) {
  const file = ledgerFile(cwd);
  const handle = acquire(file);
  try {
    const current = loadLedger(cwd);
    const result = mutator(current);
    current.projectRoot = projectRoot(cwd);
    current.revision = Number(current.revision || 0) + 1;
    current.updatedAt = new Date().toISOString();
    validateLedger(current, cwd);
    atomicWrite(file, current);
    return result;
  } finally {
    release(handle);
  }
}

export function writeLedger(cwd, ledger) {
  validateLedger(ledger, cwd);
  const file = ledgerFile(cwd);
  const handle = acquire(file);
  try {
    if (loadLedger(cwd).revision !== ledger.revision) throw new Error('Stale swarm ledger revision.');
    ledger.revision++;
    atomicWrite(file, ledger);
  } finally {
    release(handle);
  }
  return file;
}
