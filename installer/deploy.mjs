import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { renderNative } from './native.mjs';
import { renderAgy } from './agy.mjs';
import { prepare, destination } from './ownership.mjs';
import { prepareNativeHooks, removeNativeHooks } from './hooks.mjs';
import { generate, renderUpstream } from './upstream.mjs';
import { commitPackages, restorePackages } from './transaction.mjs';

export function deploy(layouts, runtime, render = generate) {
  for (const dir of [runtime, ...layouts.map(l => l.skills)]) {
    if (!path.isAbsolute(dir) || /[^\p{L}\p{N}_ .@+:/\\-]/u.test(dir)) {
      throw new Error('Unsupported path for embedded shell commands: ' + dir);
    }
  }
  if (new Set(layouts.map(l => l.skills)).size !== layouts.length) throw new Error('Hosts need separate skills directories.');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-hosts-'));
  try {
    for (const layout of layouts) {
      const { host } = layout;
      const base = path.join(temp, host);
      if (host === 'agy') {
        if (layout.overlay !== runtime) throw new Error('Mismatched overlay path.');
        renderAgy(base, layout, runtime);
        continue;
      }
      const out = path.join(base, 'upstream');
      const stage = path.join(base, 'package');
      fs.mkdirSync(out, { recursive: true });
      render(host, runtime, out);
      renderUpstream(stage, layout, runtime, out);
      renderNative(stage, layout, runtime);
    }
    commitPackages(layouts, layout => {
      const base = path.join(temp, layout.host);
      const files = prepare(layout, path.join(base, 'package'));
      const extra = layout.host === 'agy' ? prepare(layout, path.join(base, 'shared'), true) : prepareNativeHooks(layout);
      return [...files, ...extra];
    });
    for (const { host } of layouts) console.log(host + ': verified managed installation.');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

export function remove(layouts) {
  commitPackages(layouts, layout => [...prepare(layout), ...(layout.host === 'agy' ? [] : removeNativeHooks(layout))]);
  for (const { host } of layouts) console.log(host + ': removed managed package. Shared runtime retained.');
}

export function rollback(layouts) {
  restorePackages(layouts, destination);
  for (const { host } of layouts) console.log(host + ': restored previous package.');
}
