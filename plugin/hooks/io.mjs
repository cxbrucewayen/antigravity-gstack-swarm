// Antigravity launches each hook as a separate stdin/stdout JSON command.
export async function runHook(handler, onError = () => ({})) {
  let response;
  try {
    let raw = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) raw += chunk;
    response = await handler(JSON.parse(raw || '{}'));
  } catch (err) {
    response = onError(err);
  }
  process.stdout.write(JSON.stringify(response ?? {}) + '\n');
}
