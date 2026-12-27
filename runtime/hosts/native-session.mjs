// Normalizes Codex and Claude lifecycle payloads without exposing their wire formats to core.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { roleFromAgentType, safeKey } from '../core/contracts/identity.mjs';
import { stateRoot } from '../core/paths.mjs';

export function sessionIdOf(payload = {}) {
  return String(payload.session_id || payload.sessionId || payload.conversation_id ||
    payload.conversationId || payload.agent_id || payload.agentId || 'default');
}

export function cwdOf(payload = {}) {
  return typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
}

export function roleOf(payload = {}) {
  return roleFromAgentType(payload.agent_type || payload.agentType || payload.agent_name || payload.agentName);
}

export function toolNameOf(payload = {}) {
  return String(payload.tool_name || payload.toolName || payload.tool || payload.name || '').toLowerCase();
}

export function toolInputOf(payload = {}) {
  return payload.tool_input || payload.toolInput || payload.input || payload.arguments || {};
}

export function commandOf(payload = {}) {
  const input = toolInputOf(payload);
  return input.command || input.command_line || input.CommandLine || input.cmd ||
    payload.command || payload.command_line || '';
}

function patchFiles(patch) {
  if (typeof patch !== 'string') return [];
  const files = [];
  for (const line of patch.split(/\r?\n/)) {
    const match = /^\*\*\* (?:Update|Add|Delete) File:\s*(.+?)\s*$/.exec(line);
    if (match) files.push(match[1].trim());
  }
  return [...new Set(files)];
}

export function filesOf(payload = {}) {
  const input = toolInputOf(payload);
  const direct = input.file_path || input.filePath || input.notebook_path || input.notebookPath ||
    input.path || input.Path || payload.file_path || payload.filePath;
  const files = direct ? [direct] : [];
  const name = toolNameOf(payload).toLowerCase();
  if (name === 'apply_patch' || name === 'patch' || name === 'edit_file') {
    files.push(...patchFiles(input.patch || input.diff || input.command || payload.patch));
  }
  return [...new Set(files.filter(file => typeof file === 'string' && file.trim()))];
}

export function promptOf(payload = {}) {
  return payload.prompt || payload.user_prompt || payload.userPrompt || payload.last_user_message || '';
}

export function assistantTextOf(payload = {}) {
  return payload.last_assistant_message || payload.lastAssistantMessage || payload.assistant_message ||
    payload.assistantMessage || payload.last_message || payload.lastMessage || '';
}

export function explicitSkill(prompt) {
  const match = typeof prompt === 'string' && /(?:^|\s)(?:\/|\$)(gstack-[a-z0-9_-]+)/i.exec(prompt);
  return match ? match[1].toLowerCase() : null;
}

function sessionFile(host, sessionId) {
  return path.join(stateRoot(), 'native-sessions', `${host}-${safeKey(sessionId)}.json`);
}

export function rememberSkill(host, sessionId, skill) {
  if (!skill) return;
  const file = sessionFile(host, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first event */ }
  fs.writeFileSync(file, JSON.stringify({ ...previous, skill, updatedAt: new Date().toISOString() }, null, 2));
}

export function activeSkill(host, sessionId) {
  try { return JSON.parse(fs.readFileSync(sessionFile(host, sessionId), 'utf8')).skill || null; }
  catch { return null; }
}

export function nativeContext(host, payload = {}) {
  return {
    host,
    sessionId: sessionIdOf(payload),
    cwd: cwdOf(payload),
    role: roleOf(payload),
    scratchRoots: [payload.scratch_root, payload.scratchRoot].filter(Boolean),
  };
}
