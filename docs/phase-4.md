# 第四阶段：多智能体调度、共享任务账本与九专家审查

第四阶段在前三阶段的共享内核、原生技能和生命周期 Hook 之上，增加宿主无关的本地调度层。Antigravity、Codex CLI 和 Claude Code 使用同一份项目账本；宿主只负责启动命令或 Agent，调度状态、依赖和审查门禁由共享 Node 内核维护。

## 共享任务账本

账本位于当前项目的 `.gstack/swarm-ledger.json`，通过锁文件和原子替换保护并发更新。每个任务包含：

- `id`、标题、描述、优先级（`P0` 到 `P3`）和依赖任务；
- 目标宿主、岗位、允许/禁止目录；
- `queued`、`claimed`、`done`、`failed`、`blocked`、`cancelled` 状态；
- 领取者、租约、尝试次数、结果和证据；
- 有界事件日志，便于恢复和审计。

领取任务会检查依赖是否完成，并设置租约。租约过期后任务回到队列；心跳、完成、失败、释放和报告都要求宿主、角色、会话及可选的 agent ID 一致。`requeue` 只用于失败、阻塞或取消的任务。账本是项目共享数据，不按宿主拆分，因此三个宿主看到同一组任务。

## 调度 CLI

```sh
gstack swarm init
gstack swarm task add --title "实现 API" --priority P0 --role be-dev --host codex
gstack swarm task next --host claude --role fe-dev
gstack swarm task claim TASK-001 --host codex --role be-dev --session SESSION_ID
gstack swarm task heartbeat TASK-001 --host codex --role be-dev --session SESSION_ID
gstack swarm task done TASK-001 --host codex --role be-dev --session SESSION_ID --summary "API 已完成" --evidence tests/api.log
gstack swarm status
```

依赖使用 `--depends TASK-001,TASK-002`。只有依赖全部 `done` 的任务进入 ready 队列；依赖失败、阻塞或取消时，下游任务进入 `blocked`，可在处理原因后使用 `requeue` 重试。

## 九专家审查

`gstack swarm review start` 会在共享账本中创建一个审查批次和九个可并行任务：

1. Testing & Regression
2. Maintainability
3. Security & Adversarial
4. Performance
5. Data & Migration
6. API Contract
7. Product & Design
8. Simplification
9. State Machines

```sh
gstack swarm review start --title "登录改造" --base main --head HEAD
gstack swarm review report REVIEW-001 --expert security --verdict PASS --summary "未发现阻断项" --host codex --role reviewer-cso --session security-1
gstack swarm review gate REVIEW-001
```

九个专家都报告 `PASS` 时审查门禁通过；任一专家报告 `FINDINGS` 或 `BLOCKED`，或仍有专家未报告，门禁保持失败并列出具体专家。审查任务沿用普通任务租约和领取身份。review report 会在任务尚未领取时使用显式的 --host/--role/--session 原子领取，再写入审查结果；已领取的任务必须由同一身份报告。未实现跨 CLI 自动启动 Agent；那部分属于第六阶段。

门禁退出码：0 通过，1 未通过，2 参数或账本错误。`FINDINGS` 和 `BLOCKED` 对应任务失败或阻塞，修复后用 `task requeue <对应任务 ID>` 重审。`--allow/--deny` 使用相对路径，Hook 对同宿主、同会话的有效租约叠加检查。

## 验收

```sh
npm test
node --check runtime/core/swarm/schema.mjs
node --check runtime/core/swarm/ledger.mjs
node --check runtime/core/swarm/scheduler.mjs
node --check runtime/core/swarm/review-army.mjs
node --check runtime/bin/gstack-swarm.mjs
git diff --check
```

第四阶段没有改动第五阶段的跨平台安装、升级、卸载和回滚策略，也没有提前实现第六阶段的跨宿主自动派单。
