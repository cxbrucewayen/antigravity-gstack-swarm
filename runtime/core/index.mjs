// Public, host-neutral API. No CLI parsing, transcript reading or hook I/O on import.
export { HOSTS, requireHost, normalizeRole, baseShardRole, roleFromAgentType, roleKey } from './contracts/identity.mjs';
export { lockStore } from './state/locks.mjs';
export { switchEnabled } from './state/settings.mjs';
export { checkOwnership } from './policies/ownership.mjs';
export { checkCommand, checkWrite, globalFreezeActive } from './policies/tools.mjs';
export { completionReason, contractUnmet, matrixContractUnmet } from './policies/completion.mjs';
export { routeOnce, skipRoutingPrompt } from './policies/routing.mjs';
export * as qa from './qa/index.mjs';
export * as swarm from './swarm/index.mjs';
export * as paths from './paths.mjs';
