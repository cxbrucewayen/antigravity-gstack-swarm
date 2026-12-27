# 第六阶段：Codex、Claude 与 Antigravity 混合团队

在同一机器、同一项目工作树内从任意一个入口派单。用安装后的 `gstack swarm`、技能随附的 `node "<技能目录>/gstack-swarm/runtime/gstack.mjs" swarm`，或在仓库内用 `node runtime/bin/gstack-swarm.mjs` 调用下列子命令。手动领取、原生角色、单宿主模式和已有 QA 门禁仍然独立可用。

## 先检查，后执行

```sh
gstack swarm team doctor --hosts codex,claude,agy
gstack swarm task add --title "梳理 API 变动" --role architect --host codex
gstack swarm task add --title "核对兼容性" --role reviewer-cso --host claude --depends TASK-001
gstack swarm task add --title "根据兼容性结论列出回归范围" --role test-designer --host agy --depends TASK-002
gstack swarm team plan --hosts codex,claude,agy --tasks TASK-001,TASK-002,TASK-003
gstack swarm team run --hosts codex,claude,agy --tasks TASK-001,TASK-002,TASK-003 --execute
gstack swarm status
```

将示例 ID 换成命令返回的实际 ID。只调度显式选择的任务或一个审查批次。按优先级和依赖划分批次，每批每个宿主至多一个任务；已指定宿主的任务不换服务商，未指定时依次分配。上游已完成的摘要和证据传给直接下游，失败则阻塞依赖，不影响其他独立任务。已完成项跳过。优先使用独立分支，确认选择的 CLI 有权读取项目与任务资料。

- `doctor` 只探测 PATH 和帮助参数，不检查登录、配额或模型可用性。Windows 支持 .exe 和 PowerShell 7 的 .ps1 入口。可通过环境变量 `GSTACK_CODEX_CLI`、`GSTACK_CLAUDE_CLI`、`GSTACK_AGY_CLI` 指定可信 CLI 的绝对路径，包括 Node 脚本。AGY 指有打印模式的 agy CLI，不是仅打开 IDE 的启动器。
- `plan` 不启动模型、不领取；`run` 要求显式 `--execute`，预检本批所需 CLI，使用当前用户的登录与权限，可能消耗配额。提示词走 stdin，不拼进 Shell；宿主可读取工作区，派单前应审核任务、依赖摘要及证据中是否有敏感信息。默认只读或计划模式。
- 真正要改代码时，单独选择明确设置 `--host`、`--role`、`--allow "src/api/**"` 的研发任务，可加 `--deny "src/api/private/**"`，在预览和执行命令上均加 `--write`。写任务串行执行，不自动跳过宿主审批。文件边界依赖已安装、生效且继承调度环境的 Hook，不等同于操作系统沙箱，尤其不能覆盖所有 Shell 写入。
- 每次领取分配独立会话及超时加 60 秒的租约。默认超时 600 秒，`--timeout` 可设 1–7200 秒。非零退出、超时、输出过大、非法 JSON、任务 ID 错误均不会直接记为成功。普通任务返回 `taskId, status, summary, evidence`，审查则返回 `taskId, expertId, verdict, summary, evidence`。不要把完整日志或密钥写进摘要。
- 执行成功退出 0；执行或审查失败为 1；参数、账本或启动预检出错为 2。可通过 `task show <ID>` 查结果。处理故障后对失败或阻塞任务按依赖顺序 `task requeue <ID>`，再运行原命令。

## 三端联合审查

```sh
gstack swarm review start --title "登录变更" --base main --head HEAD
gstack swarm team plan --hosts codex,claude,agy --review REVIEW-001
gstack swarm team run --hosts codex,claude,agy --review REVIEW-001 --execute
gstack swarm review gate REVIEW-001
```

九个专家使用独立上下文和检查重点，一次最多三端并发，自动审查的 PASS 需要非空证据。所有结果写回同一账本；异常、缺失证据、专家不匹配记为 BLOCKED，有发现记为 FINDINGS。九项全部 PASS 后门禁才通过。回传内容仍需总控核验证据，审查不替代独立的本地和线上 QA 验收。
