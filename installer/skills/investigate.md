# 根因调查与最小修复

1. **先取证再改实现**。执行 `gstack learnings-search --limit 5 --query "<关键词>"`、`git log -n 10 --oneline`、`git diff`。收集堆栈、服务日志、浏览器 Console/Network、配置差异；偶发故障用 `gstack flaky`。给出稳定复现步骤并逆向追踪数据流。
2. 每次只验证一个 `Hypothesis #N: file:line → 机制 → 证据`，清理自己的临时探针。**3-Strike**：连续三次失败立即停止，列出排除项和缺少的输入，交用户或总控决策。
3. 根因确认且允许修复后，选本次任务唯一 ID，以 `gstack swarm-lock freeze-session --host {{host}} --session <ID> --dir "<最小责任目录>"` 记录范围。每次编辑前执行 `gstack swarm-lock check --host {{host}} --id <ID> --role debugger --file "<目标路径>"`，拒绝就停。
4. 先补失败回归测试并实跑，最小改动修复根因，横向排查同类入口。用 `gstack evidence run --label bugfix-verify -- <测试命令>` 留存回归和相邻测试结果。即使验证失败，也用 `gstack swarm-lock unfreeze-session --host {{host}} --session <ID>` 清理本任务创建的冻结。
5. 用 `gstack learnings-log` 记录经验。报告故障及复现、根因位置与假设轨迹、修复和横向排查、测试与证据。交 {{invoke}}gstack-qa-tester 复验；涉及重新部署时服务器需从零重测。
