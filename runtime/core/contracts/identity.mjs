// Only trusted adapters map host-specific payloads into a session. The core never reads transcripts.
export const HOSTS = Object.freeze(['agy', 'codex', 'claude']);

export function requireHost(host) {
  if (!HOSTS.includes(host)) throw new TypeError('Expected host: ' + HOSTS.join(' | '));
  return host;
}

export function normalizeRole(role) {
  if (role == null || role === '') return null;
  const name = String(role).replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) throw new TypeError('Invalid swarm role');
  return name;
}

/** Only namespaced custom agents are automatically treated as swarm workers. */
export function roleFromAgentType(type) {
  const match = typeof type === 'string' && /^gstack-([a-z0-9][a-z0-9_-]{1,40})$/i.exec(type);
  return match ? normalizeRole(match[1]) : null;
}

export function baseShardRole(role) {
  if (!role) return '';
  return role.replace(/-\d+$/, '');
}

export function safeKey(id) {
  return String(id).replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function roleKey(role) {
  const name = normalizeRole(role);
  if (!name) throw new TypeError('Missing swarm role');
  return 'role-' + name;
}
