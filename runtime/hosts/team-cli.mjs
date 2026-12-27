// CLI discovery and transport only. The scheduler supplies the prompt on stdin,
// never as shell source, executable names or user-controlled command options.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { requireHost } from '../core/contracts/identity.mjs';

const windows = process.platform === 'win32';
const profiles = {
  codex: {
    help: ['exec', '--help'], flags: ['--sandbox', 'read-only', 'workspace-write'],
    args: write => ['exec', '--sandbox', write ? 'workspace-write' : 'read-only', '-'],
  },
  claude: {
    help: ['--help'], flags: ['--print', '--permission-mode', '--output-format'],
    args: write => ['--print', '--permission-mode', write ? 'default' : 'plan', '--output-format', 'text'],
  },
  agy: {
    help: ['--help'], flags: ['--print', '--mode', '--sandbox', '--output-format'],
    args: write => ['--sandbox', ...(write ? [] : ['--mode', 'plan']), '--output-format', 'text', '--print'],
  },
};

function executable(host) {
  const override = process.env['GSTACK_' + host.toUpperCase() + '_CLI'];
  if (override && !path.isAbsolute(override)) throw new Error('CLI overrides must be absolute paths.');
  const candidates = override ? [override] : (process.env.PATH || '').split(path.delimiter)
    .map(dir => dir.replace(/^"|"$/g, '')).filter(dir => path.isAbsolute(dir))
    .flatMap(dir => (windows ? ['.exe', '.ps1'] : ['']).map(ext => path.join(dir, host + ext)));
  for (const file of candidates) {
    try {
      if (!fs.statSync(file).isFile()) continue;
      if (/\.[cm]?js$/i.test(file)) return { bin: process.execPath, prefix: [file] };
      if (windows && /\.ps1$/i.test(file)) return { bin: 'pwsh.exe', prefix: ['-NoProfile', '-NonInteractive', '-File', file] };
      if (windows && !/\.exe$/i.test(file)) continue;
      fs.accessSync(file, fs.constants.X_OK);
      return { bin: file, prefix: [] };
    } catch { /* continue PATH search */ }
  }
  return null;
}

function stop(child) {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (!windows) process.kill(-child.pid, 'SIGKILL');
    else spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, timeout: 5000, stdio: 'ignore' });
  } catch { /* already exited */ }
  child.kill('SIGKILL');
}

function invoke(command, args, context) {
  const { cwd, prompt, timeoutMs, actor, write, task } = context;
  return new Promise((resolve, reject) => {
    const child = spawn(command.bin, [...command.prefix, ...args], {
      cwd, windowsHide: true, detached: !windows, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, GSTACK_PROJECT_ROOT: cwd, GSTACK_TEAM_SESSION: actor.sessionId,
        GSTACK_TEAM_TASK: task.id, GSTACK_TEAM_ACCESS: write ? 'write' : 'read' },
    });
    const chunks = [];
    let size = 0;
    let failure;
    const abort = reason => {
      if (failure) return;
      failure = new Error(reason);
      stop(child);
    };
    const timer = setTimeout(() => abort('CLI timeout'), timeoutMs);
    child.once('error', () => { clearTimeout(timer); reject(new Error('CLI spawn error')); });
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 1024 * 1024) abort('CLI output too large');
      else chunks.push(chunk);
    });
    child.stdin.on('error', () => abort('CLI stdin closed'));
    child.once('close', code => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error('CLI exit ' + code));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    child.stdin.end(prompt + '\n');
  });
}

export function probeHost(host) {
  const profile = profiles[requireHost(host)];
  const command = executable(host);
  if (!command) return { host, available: false, reason: 'CLI not found' };
  const result = spawnSync(command.bin, [...command.prefix, ...profile.help], {
    encoding: 'utf8', timeout: 12000, windowsHide: true, shell: false,
  });
  const help = String(result.stdout) + String(result.stderr);
  const missing = profile.flags.filter(flag => !help.includes(flag));
  if (result.status !== 0 || missing.length) {
    return { host, available: false, reason: result.status !== 0 ? 'CLI help failed' : 'Missing: ' + missing.join(', ') };
  }
  return { host, available: true, transport: 'stdin', run: context => invoke(command, profile.args(context.write), context) };
}
