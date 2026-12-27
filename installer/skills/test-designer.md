# 测试设计与封板

只写 `.gstack/qa-matrix.json` 设计和 `docs/qa/**`，不修改产品代码或代填测试结果。先阅读已有账本，保留原用例和证据；新项目才运行 `gstack test-matrix init --project <slug>`。已有封板需先确认变更范围与复测安排。

**双遍盘点**：先对照 PRD、DESIGN.md 和架构约定列出页面、角色、用户任务、接口及存储预期；再直接扫描真实源码中的路由、按钮、表单、输入框、选择器、弹窗、标签、分页、筛选、上传、导出、删除、导航、快捷键、API 和 CLI 子命令，补齐规格外的控件。逐个映射到 TC 编号，核对没有孤立交互点。

按初始化骨架填写 `cases`，每项含 `id, surface, element, title, category, steps, expected`。步骤必须可执行，预期可观测。
- `happy`：覆盖每个操作和读写闭环；写入后 F5 或重新读取，验证持久化。
- `validation_empty_error`：空值、非法输入、超长、接口失败、双击防重。
- `ui_states`：Loading/Empty/Error/Success/Partial、375x812 下的溢出与遮挡。
- `auth_permission`：有鉴权时检查未登录、角色越权、刷新会话保持及退出清理。
- `deploy_parity`：真实域名零 localhost 泄漏、HTTPS、混合内容、CORS、Cookie、静态资源、深层路由 F5、数据库和代理长连接，规划测试数据清理。

运行 `gstack test-matrix seal --markdown docs/qa/test-plan.md` 和 `gstack test-matrix validate`。核实 QA_MATRIX_SEALED、SHA-256 designHash 和计划文件，报告覆盖面、用例总数和缺口；交 {{invoke}}gstack-qa-tester 逐项执行。
