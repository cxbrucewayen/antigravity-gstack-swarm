# GStack Swarm · {{host}} 工作流

按用户指定的范围选取下列步骤，已有项目先核对现状。仅做本地交付时不进入部署流程。用当前会话串行推进；只有用户要求委派且宿主允许时，才选用下列原生角色。{{delegate}} 交接要附输入、负责目录、禁止触碰的共享文件、验收标准与真实凭证；未执行的项目明确标出。

多智能体任务统一登记在项目 `.gstack/swarm-ledger.json`。创建任务、领取任务、心跳和完成都使用 `gstack swarm task ...`；不要直接编辑账本。需要代码终审时先运行 `gstack swarm review start`，九个专家任务全部报告后再运行 `gstack swarm review gate`。

只有用户明确要求跨宿主派单且同意将任务内容发给指定服务时，运行 `gstack swarm team doctor`，再用 `gstack swarm team plan --hosts codex,claude,agy --tasks <ID列表>` 预览。审查用 `--review <批次ID>` 替代 `--tasks`。核对后把 `team plan` 换成 `team run` 并加 `--execute`；默认只读，未明确授权写入时不加 `--write`。异常或缺证据不得宣告通过。

1. **需求与架构**：确认目标、约束、冲突和可验证的验收标准。需要时整理 `docs/specs/<slug>-spec.md`、`DESIGN.md` 和 `docs/specs/<slug>-arch.md`。优先复用，按职责分层，先确定共享类型、API、Schema、环境配置，再用 `.gstack/swarm-ownership.json` 明确各角色的 allow/deny 范围。
2. **实现和本地验收**：先红后绿，运行 `gstack evidence run --label unit -- <测试命令>`。用 {{invoke}}gstack-test-designer 扫描规格与真实源码，封板之后交 {{invoke}}gstack-qa-tester 在 local 环境逐项实测。失败交对应开发或 {{invoke}}gstack-investigate，复测至清零；同批缺陷三轮未解则停止并汇报阻塞。
3. **审查**：取得 `gstack test-matrix gate --env local` 通过证据后，使用 {{invoke}}gstack-review 复核 diff、弱化测试、职责边界、权限、数据迁移和服务器一致性风险。报告审查范围、未覆盖项与证据。
4. **仅在明确要求上线时**：使用 {{invoke}}gstack-ship，先核验本地门禁、`gstack evidence check` 与 `gstack review-read`。确认目标和操作许可后发布。记录 URL、版本；健康检查只代表可达。每次重新部署均由 gstack-prod-tester 将 server 归零，从头执行全量用例。只有 `gstack test-matrix gate --env both` 成功才报告双端通过。
5. **收尾**：汇报变更、测试计数、失败编号、证据路径与遗留风险，仅清理本任务创建的锁。

## 可用角色

{{roles}}
