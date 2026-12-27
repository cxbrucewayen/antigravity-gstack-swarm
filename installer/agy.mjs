import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyRuntime, extendedInstall } from './runtime.mjs';

const source = fileURLToPath(new URL('../plugin/', import.meta.url));
const filter = file => !file.endsWith('.tmpl') && !fs.lstatSync(file).isSymbolicLink();

export function renderAgy(stage, layout, runtime) {
  if (extendedInstall(runtime, layout.plugin)) throw new Error('Preserving extended GStack installation.');
  const root = path.join(runtime, '.agy/skills');
  const skills = fs.readdirSync(root, { withFileTypes: true }).filter(item => item.isDirectory());
  if (!skills.length) throw new Error('Incomplete upstream skills for agy.');
  const plugin = path.join(stage, 'package/plugin');
  fs.cpSync(source, plugin, { recursive: true, filter });
  for (const { name } of skills) {
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(name)) throw new Error('Invalid agy skill name: ' + name);
    const destination = path.join(plugin, 'skills', name);
    if (fs.existsSync(path.join(destination, 'SKILL.md'))) continue;
    fs.cpSync(path.join(root, name), destination, { recursive: true, filter });
    if (!fs.existsSync(path.join(destination, 'SKILL.md'))) throw new Error('Incomplete agy skill: ' + name);
    for (const dir of ['references', 'templates', 'specialists', 'sections']) {
      const extra = path.join(runtime, name.replace(/^gstack-/, ''), dir);
      if (fs.existsSync(extra)) fs.cpSync(extra, path.join(destination, dir), { recursive: true, filter, force: false });
    }
    fs.writeFileSync(path.join(destination, '.gstack-owned'), 'gstack-swarm');
  }
  copyRuntime(path.join(stage, 'shared/overlay'));
}
