#!/usr/bin/env node
/** Only Antigravity knows about wakeups, planner messages and its native board. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { core, detectSwarmWorkerRole } from './lib-paths.mjs';
import { runHook } from './io.mjs';

function readSteps(transcriptPath) {
  const steps = [];
  for (const line of fs.readFileSync(transcriptPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { steps.push(JSON.parse(line)); } catch { /* partial line */ }
  }
  return steps;
}

function finishedTurn(steps) {
  // Keep the active skill across wakeups, but only evaluate evidence from the current turn.
  let skill;
  let turnId = -1;
  for (const [index, step] of steps.entries()) {
    if (['USER_INPUT', 'SYSTEM_MESSAGE', 'WAKEUP'].includes(step.type)) turnId = index;
    for (const call of step.tool_calls || []) {
      if (call.name === 'swarm_wait' && index < steps.length - 1) turnId = index;
      const file = call.args?.Path || call.arguments?.Path;
      const match = typeof file === 'string' && /[/\\]skills[/\\](gstack-[a-z0-9-]+)[/\\]SKILL\.md$/i.exec(file);
      if (match) skill = match[1].toLowerCase();
    }
  }
  if (!skill) return null;

  const texts = [];
  let planner = '';
  let board = '';
  for (const step of steps.slice(turnId + 1)) {
    if (typeof step.content === 'string' && step.content) {
      texts.push(step.content);
      if (step.type === 'PLANNER_RESPONSE') planner = step.content;
    }
    for (const call of step.tool_calls || []) {
      if (call.name === 'ask_question' || call.name === 'swarm_wait') return null;
      if (call.name !== 'post_message') continue;
      const message = call.args?.text || call.args?.message || call.arguments?.text || call.arguments?.message;
      if (typeof message === 'string' && message) {
        texts.push(message);
        board = message;
      }
    }
  }
  return { skill, turnId, lastText: planner || board, combinedText: texts.join('\n') };
}

await runHook(payload => {
  if (!core.switchEnabled('skill_contracts') || payload?.continuationActive === true ||
      payload?.terminationReason !== 'NO_TOOL_CALL' || payload.fullyIdle === false) return {};
  const { transcriptPath, conversationId, cwd } = payload;
  if (typeof transcriptPath !== 'string' || !fs.existsSync(transcriptPath)) return {};
  const turn = finishedTurn(readSteps(transcriptPath));
  if (!turn) return {};
  const sessionId = conversationId || 'unknown';
  const reason = core.completionReason({
    ...turn, host: 'agy', sessionId,
    role: turn.skill === 'gstack-qa-tester' ? detectSwarmWorkerRole(sessionId, transcriptPath) : null,
    cwd: typeof cwd === 'string' && cwd.trim() ? path.resolve(cwd) : '',
  });
  return reason ? { decision: 'continue', reason: reason + ' (This gate blocks at most once per turn.)' } : {};
});
