#!/usr/bin/env node
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCommand, checkWrite, completionReason, routeOnce } from '../core/index.mjs';
import {
  activeSkill, assistantTextOf, commandOf, cwdOf, explicitSkill, filesOf, nativeContext,
  promptOf, rememberSkill, sessionIdOf, toolNameOf, toolInputOf,
} from '../hosts/native-session.mjs';

const argv = process.argv.slice(2);
const value = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const host = value('--host') || process.env.GSTACK_HOST || 'codex';
const requestedEvent = value('--event');

function eventOf(payload) {
  return requestedEvent || payload.hook_event_name || payload.hookEventName || payload.event || '';
}

function reasonOf(result, fallback) {
  return result?.reason || fallback;
}

function deny(event, reason) {
  return {
    hookSpecificOutput: {
      hookEventName: event,
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}

function denyPermission(event, reason) {
  return {
    hookSpecificOutput: {
      hookEventName: event,
      decision: { behavior: 'deny', message: reason },
    },
  };
}

function allow(event) {
  return { hookSpecificOutput: { hookEventName: event, permissionDecision: 'allow' } };
}

function contextMessage(message) {
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: message } };
}

function commandResult(host, payload, event) {
  const command = commandOf(payload);
  if (!command) return event === 'PermissionRequest'
    ? denyPermission(event, '[gstack native hook] Missing command in tool payload.')
    : deny(event, '[gstack native hook] Missing command in tool payload.');
  const normalized = toolNameOf(payload);
  const shell = normalized === 'powershell' ? 'PowerShell' : normalized === 'shell' ? 'Shell' : 'Bash';
  const result = checkCommand({ command, cwd: cwdOf(payload), shell });
  if (result.decision === 'deny') {
    const reason = reasonOf(result, '[gstack careful] Command blocked.');
    return event === 'PermissionRequest' ? denyPermission(event, reason) : deny(event, reason);
  }
  // PermissionRequest leaves an ordinary approval prompt visible. Claude also
  // accepts `ask` during PreToolUse; Codex currently treats that shape as unsupported.
  if (event === 'PermissionRequest' && result.decision === 'allow') return {};
  if (result.decision === 'ask' && event === 'PreToolUse' && host === 'claude') {
    return { hookSpecificOutput: { hookEventName: event, permissionDecision: 'ask', permissionDecisionReason: reasonOf(result, '[gstack careful] Approval required.') } };
  }
  return {};
}

function writeResult(payload, event) {
  const files = filesOf(payload);
  if (!files.length) return deny(event, '[gstack native hook] Missing file path or patch file list in write payload.');
  for (const filePath of files) {
    const result = checkWrite({ ...nativeContext(host, payload), filePath, edit: /edit|patch/i.test(toolNameOf(payload)) });
    if (result.decision === 'deny') {
      const reason = reasonOf(result, '[gstack-swarm-lock] File write blocked.');
      return event === 'PermissionRequest' ? denyPermission(event, reason) : deny(event, reason);
    }
  }
  return {};
}

function preTool(host, payload, event) {
  const normalized = toolNameOf(payload);
  if (/^(bash|powershell|shell|command|run_command)$/.test(normalized)) return commandResult(host, payload, event);
  if (/^(edit|write|notebookedit|apply_patch|patch|edit_file|write_file)$/.test(normalized)) return writeResult(payload, event);
  return {};
}

function promptSubmit(payload) {
  const context = nativeContext(host, payload);
  const session = sessionIdOf(payload);
  const prompt = String(promptOf(payload) || '');
  const explicit = explicitSkill(prompt);
  if (explicit) rememberSkill(host, session, explicit);
  const routed = routeOnce({
    ...context,
    prompt,
    skillMdFor: skill => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', skill, 'SKILL.md'),
  });
  if (!routed) return {};
  rememberSkill(host, session, routed.skill);
  return contextMessage(`[gstack skill routing] This request matches ${routed.skill}. Read ${routed.skillMdPath} and follow its procedure.`);
}

function stop(payload, event) {
  if (payload.stop_hook_active === true || payload.stopHookActive === true) return {};
  const session = sessionIdOf(payload);
  const skill = activeSkill(host, session) || explicitSkill(promptOf(payload));
  const lastText = String(assistantTextOf(payload) || '');
  if (!skill || !lastText) return {};
  const reason = completionReason({
    ...nativeContext(host, payload),
    skill,
    turnId: payload.turn_id || payload.turnId || payload.prompt_id || payload.promptId || 'native',
    lastText,
    combinedText: String(payload.transcript_summary || payload.transcriptSummary || lastText),
  });
  return reason ? { decision: 'block', reason: reason + ' (This gate blocks at most once per turn.)' } : {};
}

async function main(payload) {
  const event = eventOf(payload);
  if (event === 'PreToolUse' || event === 'PermissionRequest') return preTool(host, payload, event);
  if (event === 'UserPromptSubmit') return promptSubmit(payload);
  if (event === 'Stop' || event === 'SubagentStop') return stop(payload, event);
  if (event === 'SessionStart' || event === 'SubagentStart' || event === 'PostToolUse') return {};
  return {};
}

let raw = '';
try {
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  const payload = JSON.parse(raw || '{}');
  process.stdout.write(JSON.stringify(await main(payload)) + '\n');
} catch (error) {
  const event = requestedEvent || 'PreToolUse';
  const response = event === 'PermissionRequest'
    ? denyPermission(event, `[gstack native hook] ${error.message}`)
    : event === 'PreToolUse'
    ? deny(event, `[gstack native hook] ${error.message}`)
    : {};
  process.stdout.write(JSON.stringify(response) + '\n');
}
