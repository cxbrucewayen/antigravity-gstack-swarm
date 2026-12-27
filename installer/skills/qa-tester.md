# 双环境逐项执行

只测试，不直接修改 `.gstack/qa-matrix.json` 和业务源码。所有结果经 CLI 串行登记。先 `gstack test-matrix validate` 确认设计已封板。按用户目标选择环境，替换以下占位参数：

- **QA_ENV: local**：启动服务后首次 `gstack test-matrix start-env --env local --url "http://localhost:<PORT>"`；修复后用 `gstack test-matrix invalidate --env local --failed-only` 并覆盖相关回归。
- **QA_ENV: server**：先确认获准测试的真实远端 URL、版本和数据范围，拒绝 localhost/127.0.0.1。每次新部署先 `gstack test-matrix start-env --env server --url "<URL>" --deploy-id "<SHA>"`，从 0/N 重测。相同版本续测先看 status，避免无意清零。

1. `gstack test-matrix next --env <local|server> --limit 15` 拉取待测清单。逐条执行 steps，用 `gstack browse`、实际浏览器或 HTTP/CLI 验证；读代码不算实测。
2. 核对 DOM、交互与五态、375x812、Console、Network、刷新持久化。线上额外查 localhost 泄漏、HTTPS/CORS、Cookie、静态资源和深层路由 F5。只创建获准的 [QA-TEST] 数据并在验证后清理。
3. 立即登记日志、截图路径和实际观察，不编造凭证。`gstack test-matrix record --env <环境> --id TC-001 --status PASS --evidence "<证据>"`，失败用 `--status FAIL --actual "<复现现象>" --evidence "<证据>"`。同页可 `gstack test-matrix batch-record --env <环境> --json '<记录数组>'`。继续测其他独立用例，受阻项保留为 UNTESTED。
4. 用 `gstack test-matrix status --env <环境>` 检查进度。本地运行 `gstack test-matrix gate --env local`，服务器验收运行 `gstack test-matrix gate --env both`。仅在相应门禁 GATE_STATUS: PASS 且零 FAIL 和 UNTESTED 时报告 `QA_VERDICT: PASS`。
5. 否则报告 `QA_VERDICT: FAIL`，附 QA_ENV、失败及未测编号、日志、截图和阻塞。疑难问题交 {{invoke}}gstack-investigate；连续三轮失败停止并汇报。修复并重新部署后再次从零验证 server。
