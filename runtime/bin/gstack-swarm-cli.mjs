import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Resolve a symlinked launcher without treating a same-named importing module as the CLI.
export function isMain(url) {
  if (!process.argv[1]) return false;
  try { return url === pathToFileURL(realpathSync(process.argv[1])).href; }
  catch { return false; }
}

export function parseFlags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[k] = true;
      else {
        out[k] = next;
        i++;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}
