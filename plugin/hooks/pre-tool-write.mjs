#!/usr/bin/env node
import { agyContext, core } from './lib-paths.mjs';
import { runHook } from './io.mjs';

await runHook(payload => {
  const filePath = payload?.toolCall?.args?.Path;
  if (typeof filePath !== 'string' || !filePath) return { decision: 'allow' };
  const context = agyContext({
    conversationId: payload.conversationId,
    transcriptPath: payload.transcriptPath,
    cwd: payload.cwd || process.cwd(),
  });
  return core.checkWrite({ ...context, filePath, edit: payload.toolCall.name === 'edit_file' });
}, err => core.globalFreezeActive()
  ? { decision: 'deny', reason: `[gstack freeze] Hook error while freeze is active (fail closed): ${err.message}` }
  : { decision: 'allow' });
