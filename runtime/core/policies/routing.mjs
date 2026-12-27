import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { IS_WIN, buildCleanEnv, gstackRoot, resolveBun, stateRoot } from '../paths.mjs';
import { requireHost } from '../contracts/identity.mjs';
import { switchEnabled } from '../state/settings.mjs';

/** Slash commands, system/hand-back messages from other agents are never routed. */
export function skipRoutingPrompt(prompt) {
  return !prompt
    || prompt.startsWith('/')
    || /^\$gstack-[\w-]+\b/i.test(prompt)
    || prompt.startsWith('<SYSTEM_MESSAGE>')
    || prompt.includes('<cross-session-message')
    || prompt.includes('<agent-message')
    || prompt.includes('<teammate-message');
}

function upstreamRoute(prompt) {
  const root = gstackRoot();
  const routeBin = path.join(root, 'bin', 'gstack-skill-route');
  if (!fs.existsSync(routeBin)) return null;
  const bunCfg = IS_WIN ? 'NUL' : '/dev/null';
  const r = spawnSync(resolveBun(), ['--no-env-file', `--config=${bunCfg}`, routeBin, '--explain', prompt, '--json'], {
    encoding: 'utf8',
    timeout: 3000,
    env: buildCleanEnv({ GSTACK_INSTALLED_SKILLS_DIR: root }),
  });
  if (r.status !== 0 || !r.stdout) return null;
  return JSON.parse(r.stdout);
}

/** resolveRoute returns gstack-skill-route JSON. Each host supplies its own skill location. */
export function routeOnce({ host, sessionId = 'default', prompt, skillMdFor }, resolveRoute = upstreamRoute) {
  requireHost(host);
  if (typeof prompt !== 'string' || !switchEnabled('skill_routing')) return null;
  prompt = prompt.trim();
  if (skipRoutingPrompt(prompt)) return null;
  const hooksDir = path.join(stateRoot(), 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const seenFile = path.join(hooksDir, `${host}-routed-turns.json`);
  const hash = crypto.createHash('sha1').update(`${sessionId}:${prompt}`).digest('hex').slice(0, 16);
  let seen = {};
  try { seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')); } catch { seen = {}; }
  if (seen[sessionId] === hash) return null;

  const res = resolveRoute(prompt);
  const routeName = res?.route?.skill || res?.route;
  if (!routeName || typeof routeName !== 'string') return null;

  const normalized = routeName.replace(/^\//, '');
  const skill = normalized.startsWith('gstack-') ? normalized : `gstack-${normalized}`;
  if (!/^gstack-[a-z0-9_-]+$/i.test(skill)) return null;
  const skillMdPath = skillMdFor(skill);
  if (!skillMdPath || !fs.existsSync(skillMdPath)) return null;

  seen = { ...seen, [sessionId]: hash };
  const keys = Object.keys(seen);
  if (keys.length > 100) delete seen[keys[0]];
  fs.writeFileSync(seenFile, JSON.stringify(seen));

  const trigger = typeof res?.route?.trigger === 'string' ? res.route.trigger : '-';
  const hostTag = host === 'agy' ? 'antigravity' : host;
  fs.appendFileSync(
    path.join(hooksDir, 'skill-route.log'),
    `${new Date().toISOString()} session=${sessionId} event=routed skill=${skill} trigger=${JSON.stringify(trigger)} chars=${prompt.length} host=${hostTag}\n`,
  );
  return { skill, skillMdPath, trigger };
}
