// Antigravity transcript grammar and scratch space belong to this adapter, not the lock policy.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { homeDir, stateRoot } from '../core/paths.mjs';

export function agyContext({ conversationId, transcriptPath, cwd, role }) {
  return {
    host: 'agy', sessionId: conversationId, cwd,
    role: role === undefined ? detectSwarmWorkerRole(conversationId, transcriptPath) : role,
    scratchRoots: [path.join(homeDir(), '.gemini', 'antigravity', 'brain')],
  };
}

export function isCoordinatorTranscript(head) {
  if (!head) return false;
  if (/[/\\]skills[/\\]gstack-swarm[/\\]SKILL\.md/i.test(head)) return true;
  if (/# You are the swarm coordinator|[/\\]native_swarm[/\\]SKILL\.md/i.test(head)) return true;
  return false;
}

function extractFirstInputContent(head) {
  const lines = head.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('{')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj?.type === 'USER_INPUT' && typeof obj.content === 'string') return obj.content;
        if (typeof obj?.content === 'string' && obj.content.trim()) return obj.content;
      } catch {
        /* partial line */
      }
    } else {
      return head;
    }
  }
  return '';
}

export function detectSwarmWorkerRole(conversationId, transcriptPath) {
  if (!conversationId || !transcriptPath || !fs.existsSync(transcriptPath)) return null;
  let head = '';
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(24576);
    const bytes = fs.readSync(fd, buf, 0, 24576, 0);
    head = buf.subarray(0, bytes).toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  if (!head) return null;

  const cacheFile = path.join(stateRoot(), 'swarm-locks', '.role-cache.json');
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  let cache = {};
  try {
    cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  } catch {
    cache = {};
  }

  if (isCoordinatorTranscript(head)) {
    if (cache[conversationId] !== null) {
      cache[conversationId] = null;
      try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* ignore */ }
    }
    return null;
  }

  if (Object.hasOwn(cache, conversationId)) return cache[conversationId];

  const firstContent = extractFirstInputContent(head);
  if (/^\s*(?:<[^>]+>\s*)*\/swarm\b/i.test(firstContent)) {
    cache[conversationId] = null;
    try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* ignore */ }
    return null;
  }

  let detected = null;
  const m = /(?:^|\n)\s*(?:<[^>]+>\s*)*@([a-z0-9][a-z0-9_-]{1,23})\b/i.exec(firstContent);
  if (m) {
    const candidate = m[1].toLowerCase();
    if (!['coordinator', 'all', 'narrator', 'monitor'].includes(candidate)) {
      if (/swarm_worker|read_board|post_message|\[swarm:gstack-swarm\]|【任务目标】|【核心职责】|【必读技能】|You own /i.test(head)) {
        detected = candidate;
      }
    }
  }

  if (detected !== null || head.length >= 4096) {
    cache[conversationId] = detected;
    try {
      const keys = Object.keys(cache);
      if (keys.length > 200) delete cache[keys[0]];
      fs.writeFileSync(cacheFile, JSON.stringify(cache));
    } catch {
      /* ignore */
    }
  }
  return detected;
}
