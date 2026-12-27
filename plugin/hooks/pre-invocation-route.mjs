#!/usr/bin/env node
import * as path from 'node:path';
import { core, pluginRoot } from './lib-paths.mjs';
import { runHook } from './io.mjs';

await runHook(payload => {
  const routed = core.routeOnce({
    host: 'agy',
    sessionId: typeof payload?.conversationId === 'string' ? payload.conversationId : 'default',
    prompt: payload?.lastUserInput,
    skillMdFor: skill => path.join(pluginRoot(), 'skills', skill, 'SKILL.md'),
  });
  if (!routed) return {};
  const msg = `[gstack skill routing] This request matches the "${routed.skill}" workflow. Read "${routed.skillMdPath}" with read_file and follow its procedure (disable via: gstack config set skill_routing off).`;
  return { injectSteps: [{ systemMessage: { systemMessage: msg } }] };
});
