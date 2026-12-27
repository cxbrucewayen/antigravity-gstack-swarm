# 第一阶段：三宿主共享内核

**交付的是代码库中的内核和兼容入口，不是三套已注册的插件。** Antigravity 沿用现有安装器、Hook 事件和 `/swarm` 入口。Codex CLI、Claude Code 可以使用同一套 Node 接口并通过 `swarm-lock` 做离线检查；原生技能发现、子智能体注册、事件转换及自动拦截属于后续阶段。本阶段没有新增任务看板、部署流程或跨端自动派单。

## 1. 迁移前比对

比对基线：仓库 `0af5463`（v1.1.0）与本地 Antigravity 安装（插件也标记为 v1.1.0，上游运行时 1.104.1.0）。下表反映这次比对，不假定所有机器的全局安装相同。

| 文件或能力 | 处理 |
| --- | --- |
| `runtime/hosts/agy.ts`、`bin-shim/bun`、插件规则、调查与测试技能 | 与本机对应文件一致；原样保留。 |
| `gstack-test-matrix.mjs` | 原版与本机一致。提取验证、封板、证据登记、重新部署清零和门禁，保留 CLI、导出接口、账本格式和设计摘要。 |
| 本地 `hooks/gate-rules.mjs` | 复用配置优先级、命令检查、提示去重、文本与矩阵契约。用静态模块引用替代加载多份不同版本的策略。 |
| 本地增强的 `gstack-swarm-lock.mjs` | 复用显式角色、`gstack-<role>` 名称映射、角色锁和冻结；保留旧会话 ID、分片角色、总控识别、项目授权表。 |
| `gstack-dispatch.mjs` | 共用 Bash/Bun 与 PATH 解析，异常终止不再返回成功。保留仓库 `cso` 入口，实际执行仍依赖上游二进制。 |
| 本机设备团队、`swarm-run`、`win-browse-daemon.mjs`、定制插件说明及派单提示词 | 属于另一套扩展组合，未整包移植，也未改写全局文件。设备执行、进程管理及宿主提示词需另外核对。 |

**升级保护**：两个安装脚本在更新 Git 或替换插件前调用 `scripts/stage-runtime.mjs check`。若发现锁引擎含 `team-start` 或插件含 `win-browse-daemon.mjs`，预检以状态码 1 停止。遇到该提示请保留原安装，先单独比对扩展，在本仓库运行下节测试。预检只识别上述两类已知差异，不是通用备份或回滚机制。不要用卸载脚本消除提示。

## 2. 无需安装即可验证

在仓库根目录使用 Node.js 22：

```sh
npm test
node runtime/bin/gstack-swarm-lock.mjs check --host agy --role pm-ceo --file docs/spec.md
node runtime/bin/gstack-swarm-lock.mjs check --host codex --role qa-tester --file src/main.ts
node runtime/bin/gstack-swarm-lock.mjs check --host claude --agent-type gstack-test-designer --file docs/qa/plan.md
```

在没有自定义权限表和锁的环境下，三条检查预期依次为放行、拒绝、放行（退出码 0、1、0）。`check` 不执行写入。测试在临时目录中复制真实安装清单，验证四个 Antigravity Hook、CLI 分发和宿主状态隔离；不请求模型，不启动云服务，也不修改用户级配置。

## 3. 共享接口

共享内核放在 `runtime/core/`，与现有 `runtime/bin/` 和 `runtime/hosts/` 并列，便于在安装前后保持相同的相对导入路径。宿主的原始事件、转录文件格式和输出协议不进入内核。

```js
import { checkWrite, completionReason, roleFromAgentType, qa } from './runtime/core/index.mjs';

const context = {
  host: 'codex', sessionId: 'worker-17', cwd: process.cwd(),
  role: roleFromAgentType('gstack-qa-tester-1'),
};
const write = checkWrite({ ...context, filePath: 'src/main.ts', edit: true });
const reminder = completionReason({
  ...context, skill: 'gstack-qa-tester', turnId: 'turn-3', lastText: 'QA_VERDICT: PASS',
});
const release = qa.evaluateMatrixGate(context.cwd, 'both');
```

- `host` 仅接受 `agy`、`codex`、`claude`。由可信适配层给出身份，`role` 使用 `qa-tester-1` 这类规范角色名；`null` 表示没有 Swarm 角色。`roleFromAgentType` 只映射以 `gstack-` 开头的专用角色名。角色参数是检查上下文，不是身份认证。
- `checkOwnership` 返回 `{ allowed, reason? }`；`checkWrite` 叠加全局冻结，`checkCommand` 调用上游检查脚本，均返回 `{ decision, reason? }`。调用方负责让每个待写路径都经过检查，`check` 本身不是系统级文件隔离。
- `routeOnce` 接受 `{ host, sessionId, prompt, skillMdFor }`。宿主自行决定技能文件位置与提示注入方式。
- `completionReason` 返回提示原因或空字符串。相同宿主、会话、回合和技能最多提示一次。**无提示不等于验收通过**；正式交付使用 `qa.evaluateMatrixGate` 或 `gstack test-matrix gate --env both`。没有 `cwd` 时沿用旧的文本契约。
- `plugin/hooks/` 只负责 Antigravity 事件转换；`runtime/hosts/agy-session.mjs` 负责转录识别和产物目录。原 `runtime/bin/gstack-swarm-lock.mjs`、`runtime/bin/gstack-test-matrix.mjs` 继续作为兼容入口。

## 4. 状态和边界

| 数据 | 位置 / 语义 |
| --- | --- |
| 运行时和状态根 | `GSTACK_ROOT` 覆盖原 `~/.gemini/gstack`；状态依次使用 `GSTACK_STATE_ROOT`、`GSTACK_HOME`、`~/.gstack`。 |
| 项目共享 | `<cwd>/.gstack/swarm-ownership.json` 与 `<cwd>/.gstack/qa-matrix.json`。相同工作区共用测试证据；本阶段没有并发写入仲裁，请串行登记。 |
| 会话锁和冻结 | Antigravity 继续使用状态根下的 `swarm-locks/` 和 `freeze-sessions/`。其余宿主使用 `hosts/<host>/` 下的对应目录。`--all` 仅清理所选宿主；未指定 `--host` 时仍是 `agy`。 |
| 角色锁 | `--role <role>` 对应 `role-<role>`，在同一宿主内共享。并行项目优先使用不同 `--id` 或独立状态根。 |
| 路由和回合 | `hooks/<host>-routed-turns.json`、`skill-contracts/<host>-<session>.json`；沿用原 `agy` 文件名。 |
| 全局冻结 | `freeze-dir.txt` 保持全局语义，与 `freeze-session` 有别。 |

测试执行者直接修改 QA 账本的禁止规则先于临时目录豁免和显式允许表。其余路径检查沿用会话冻结、显式锁、项目权限表和角色默认规则。后续原生适配应复用这一入口，不复制规则。
