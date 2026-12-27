#!/usr/bin/env node
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { paths } from '../runtime/core/index.mjs';
import { hostPaths, installPlan, resolveHosts } from '../installer/hosts.mjs';
import { deploy, remove, rollback } from '../installer/deploy.mjs';

function main([action, ...args]) {
  const { values } = parseArgs({ args, options: {
    hosts: { type: 'string' }, 'dry-run': { type: 'boolean' },
  } });
  const hosts = resolveHosts(values.hosts);
  const runtime = path.resolve(paths.gstackRoot());
  const agy = hostPaths('agy');
  const native = hosts.filter(h => h !== 'agy').map(hostPaths);
  if (values['dry-run'] && action !== 'plan') throw new Error('--dry-run is for installation plans only.');

  if (action === 'plan') {
    const mode = installPlan(hosts, runtime, agy.plugin);
    if (values['dry-run']) {
      console.log('Dry run: ' + hosts.join(', ') + ' | ' + mode + ' runtime: ' + runtime);
      if (hosts.includes('agy')) console.log('agy: ' + (mode === 'reuse' ? 'preserve ' : '') + agy.plugin);
      for (const l of native) console.log(l.host + ': ' + l.skills + ' | ' + l.agents);
    } else {
      // One line consumed by both shell entry points.
      console.log(mode + ':' + hosts.join(','));
    }
  } else if (action === 'deploy' || action === 'upgrade') {
    if (action === 'upgrade' && !values.hosts) throw new Error('Specify hosts for upgrade.');
    deploy(hosts.map(hostPaths), runtime);
  } else if (action === 'uninstall' || action === 'rollback') {
    if (values.hosts?.trim().toLowerCase() === 'auto' || (action === 'rollback' && !values.hosts)) {
      throw new Error('Specify hosts explicitly for ' + action + '.');
    }
    const layouts = hosts.map(hostPaths);
    if (action === 'rollback') rollback(layouts);
    else {
      remove(layouts);
      console.log(hosts.includes('agy') ? 'plugin-only' : 'native-only');
    }
  } else throw new Error('Expected plan, deploy, upgrade, uninstall or rollback.');
}

try { main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
