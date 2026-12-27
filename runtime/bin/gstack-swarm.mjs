#!/usr/bin/env node
import * as path from 'node:path';
import { isMain, parseFlags } from './gstack-swarm-cli.mjs';
import { HOSTS, requireHost } from '../core/contracts/identity.mjs';
import { probeHost } from '../hosts/team-cli.mjs';
import * as swarm from '../core/swarm/index.mjs';

function cwdOf(flags) {
  return flags.cwd ? path.resolve(String(flags.cwd)) : process.cwd();
}

function positional(flags, index = 0) {
  const value = flags._[index];
  return value && value !== true ? String(value) : null;
}

function list(value) {
  if (value == null || value === true || value === '') return [];
  return String(value).split(',').map(item => item.trim()).filter(Boolean);
}

function actor(flags) {
  return {
    host: flags.host,
    role: flags.role,
    sessionId: flags.session || flags['session-id'],
    agentId: flags.agent || flags['agent-id'],
  };
}

function print(value) {
  console.log(JSON.stringify(value, null, 2));
}

function usage() {
  console.log(`gstack swarm — shared multi-agent task ledger and nine-expert review army

Ledger:
  gstack swarm init [--cwd <dir>]
  gstack swarm status [--cwd <dir>]
  gstack swarm task add --title <text> [--priority P0|P1|P2|P3] [--role <role>] [--host agy|codex|claude] [--depends TASK-001,TASK-002]
  gstack swarm task list [--status queued|claimed|done|failed|blocked|cancelled]
  gstack swarm task claim [TASK-001] --host <host> --role <role> --session <id> [--lease-seconds 900]
  gstack swarm task heartbeat TASK-001 --host <host> --role <role> --session <id>
  gstack swarm task done TASK-001 --host <host> --role <role> --session <id> --summary <text> [--evidence <path>]
  gstack swarm task fail TASK-001 --host <host> --role <role> --session <id> --reason <text>
  gstack swarm task release TASK-001 --host <host> --role <role> --session <id>
  gstack swarm task requeue TASK-001

Mixed team:
  gstack swarm team doctor [--hosts agy,codex,claude]
  gstack swarm team plan --hosts codex,claude,agy (--tasks TASK-001,TASK-002 | --review REVIEW-001)
  gstack swarm team run --hosts codex,claude,agy (--tasks TASK-001,TASK-002 | --review REVIEW-001) --execute [--timeout 600] [--write]

Review Army:
  gstack swarm review experts
  gstack swarm review start --title <text> [--base <ref>] [--head <ref>]
  gstack swarm review list
  gstack swarm review show REVIEW-001
  gstack swarm review report REVIEW-001 --expert security --verdict PASS|FINDINGS|BLOCKED --summary <text> --host <host> --role reviewer-cso --session <id>
  gstack swarm review gate REVIEW-001`);
}

async function main(argv) {
  const [group, ...tail] = argv;
  const action = tail[0] && !tail[0].startsWith('--') ? tail[0] : null;
  const rest = action ? tail.slice(1) : tail;
  const flags = parseFlags(rest);
  const cwd = cwdOf(flags);
  if (!group || group === '--help' || group === '-h' || group === 'help') return usage();
  if (group === 'team') {
    if (!action || action === 'help') return usage();
    for (const key of Object.keys(flags)) {
      if (!['_', 'hosts', 'tasks', 'review', 'execute', 'write', 'cwd', 'timeout'].includes(key) ||
          (flags[key] === true && key !== 'execute' && key !== 'write')) throw new Error('Invalid team option --' + key);
    }
    const hosts = list(flags.hosts).map(requireHost);
    if (action === 'doctor') {
      const capabilities = (hosts.length ? hosts : HOSTS).map(probeHost);
      if (!capabilities.every(item => item.available)) process.exitCode = 1;
      return print(capabilities);
    }
    const options = { hosts, taskIds: list(flags.tasks), reviewId: flags.review,
      execute: flags.execute, write: flags.write === true, timeoutSeconds: flags.timeout };
    if (action === 'plan') return print(swarm.planTeam(cwd, options));
    if (action !== 'run') throw new Error('Unknown team command: ' + action);
    const result = await swarm.runTeam(cwd, options, probeHost);
    if (!result.ok) process.exitCode = 1;
    return print(result);
  }
  if (group !== 'task' && group !== 'review' && !['init', 'status'].includes(group)) throw new Error(`Unknown swarm command: ${group}`);

  if (group === 'init') return print({ ledger: swarm.ensureLedger(cwd), status: swarm.ledgerStatus(cwd) });
  if (group === 'status') return print(swarm.ledgerStatus(cwd));

  if (group === 'task') {
    if (!action || action === 'help') return usage();
    if (action === 'add') return print(swarm.addTask(cwd, {
      id: flags.id, title: flags.title || positional(flags), description: flags.description,
      priority: flags.priority, role: flags.role, host: flags.host,
      dependsOn: list(flags.depends || flags['depends-on']), allowPaths: list(flags.allow), denyPaths: list(flags.deny),
      createdBy: actor(flags),
    }));
    if (action === 'list') return print(swarm.listTasks(cwd, { status: flags.status, host: flags.host, kind: flags.kind }));
    if (action === 'show') return print(swarm.getTask(cwd, flags.id || positional(flags)));
    if (action === 'next') return print(swarm.readyTasks(cwd, { host: flags.host, role: flags.role }));
    const taskId = flags.id || positional(flags);
    if (action === 'claim') return print(swarm.claimTask(cwd, { ...actor(flags), taskId, leaseSeconds: flags['lease-seconds'] }));
    if (action === 'heartbeat') return print(swarm.heartbeatTask(cwd, { ...actor(flags), taskId, leaseSeconds: flags['lease-seconds'] }));
    if (action === 'done' || action === 'fail' || action === 'block' || action === 'cancel') {
      const statuses = { done: 'done', fail: 'failed', block: 'blocked', cancel: 'cancelled' };
      return print(swarm.finishTask(cwd, {
        ...actor(flags), taskId, status: statuses[action], summary: flags.summary,
        reason: flags.reason, evidence: list(flags.evidence),
      }));
    }
    if (action === 'release') return print(swarm.releaseTask(cwd, { ...actor(flags), taskId }));
    if (action === 'requeue') return print(swarm.requeueTask(cwd, taskId));
    throw new Error(`Unknown swarm task command: ${action}`);
  }

  if (action === 'experts') return print(swarm.listExperts());
  if (action === 'start') {
    const review = swarm.startReview(cwd, { title: flags.title, base: flags.base, head: flags.head });
    return print(swarm.materializeReviewTasks(cwd, review.id));
  }
  if (action === 'list') return print(swarm.listReviews(cwd));
  if (action === 'show') return print(swarm.getReview(cwd, flags.id || positional(flags)));
  if (action === 'report') return print(swarm.reportReview(cwd, {
    reviewId: flags.id || positional(flags), expertId: flags.expert,
    verdict: flags.verdict, summary: flags.summary, reason: flags.reason, evidence: list(flags.evidence),
    ...actor(flags), leaseSeconds: flags['lease-seconds'],
  }));
  if (action === 'gate') {
    const result = swarm.reviewGate(cwd, flags.id || positional(flags));
    if (!result.ok) process.exitCode = 1;
    return print(result);
  }
  throw new Error(`Unknown swarm review command: ${action}`);
}

if (isMain(import.meta.url)) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
