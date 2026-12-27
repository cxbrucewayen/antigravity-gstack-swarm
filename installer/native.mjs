import * as fs from 'node:fs';
import * as path from 'node:path';
import { paths } from '../runtime/core/index.mjs';
import { roles, agentText } from './roles.mjs';
import { copyRuntime } from './runtime.mjs';

const skills = [
  ['swarm', 'coordinator', 'GStack 研发工作流：需求、架构、开发、测试设计、双环境 QA、代码审查与发布交接。'],
  ['investigate', 'debugger', '排查故障与回归：用真实证据定位根因，单假设实验、三次熔断、最小修复和回归验证。'],
  ['test-designer', 'test-designer', '盘点规格及真实代码中的每个交互点，设计双环境测试用例，封板 QA 矩阵。'],
  ['qa-tester', 'qa-tester', '执行已封板的 QA 测试矩阵，逐项登记本地或服务器证据，每次部署从零验收。'],
];

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

export function openaiMetadata(name, description) {
  return `interface:
  display_name: "${name}"
  short_description: ${JSON.stringify(description)}
  default_prompt: "Use $${name} for this task."
`;
}

export const customNames = new Set(skills.map(([id]) => 'gstack-' + id));

export function renderNative(stage, layout, runtime) {
  const { host } = layout;
  const codex = host === 'codex';
  const invoke = codex ? '$' : '/';
  const skillPath = paths.toPosixPath(layout.skills);
  const command = `node "${skillPath}/gstack-swarm/runtime/gstack.mjs"`;
  const sidecar = path.join(stage, 'skills/gstack-swarm/runtime');
  copyRuntime(sidecar);
  // Keep the host-aware lock/QA implementation even when the user's upstream predates it.
  write(path.join(sidecar, 'gstack.mjs'), `import { fileURLToPath } from 'node:url';
process.env.GSTACK_ROOT = ${JSON.stringify(runtime)};
process.env.GSTACK_SWARM_BIN = fileURLToPath(new URL('./bin/', import.meta.url));
await import('./bin/gstack-dispatch.mjs');
`);

  const fields = {
    host, invoke,
    delegate: codex ? '按名称请求 Codex 使用对应子智能体。' : '通过 Claude Code 的 Agent 工具按名称选择子智能体。',
    roles: roles.map(role => '- ' + role.name + '：' + role.description).join('\n'),
  };
  for (const [id, role, description] of skills) {
    const name = 'gstack-' + id;
    const dir = path.join(stage, 'skills', name);
    const source = fs.readFileSync(new URL('./skills/' + id + '.md', import.meta.url), 'utf8');
    const body = source.replace(/\{\{(\w+)\}\}/g, (_, key) => fields[key]);
    const rule = '在项目根目录操作。下文 `gstack` 代表 `' + command + '`。遵守宿主权限，写入前手动执行 `gstack swarm-lock check --host ' +
      host + ' --role ' + role + ' --file "<目标路径>"`，拒绝时停止。' +
      (role === 'qa-tester' ? '服务器验收使用 `--role prod-tester`。' : '');
    write(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${rule}\n\n${body}`);
    if (codex) write(path.join(dir, 'agents/openai.yaml'), openaiMetadata(name, description));
  }
  for (const role of roles) {
    const file = role.name + (codex ? '.toml' : '.md');
    write(path.join(stage, 'agents', file), agentText(role, { host, invoke, command, skills: skillPath }));
  }
}
