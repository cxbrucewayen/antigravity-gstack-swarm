# 第三阶段：Codex 与 Claude 原生 Hook 事件适配

本阶段在第二阶段的三端 Skills、Agents 和安装器之上，给 Codex CLI 与 Claude Code 接入原生生命周期 Hook。Antigravity 继续使用原有 `plugin/hooks.json`，没有替换或降级已有 Hook。

## 已接入事件

| 事件 | 作用 |
| --- | --- |
| `PreToolUse` | 将命令、写文件、编辑文件和 `apply_patch` 规范化，调用共享 destructive guard、freeze、角色归属和 QA 账本保护。拒绝结果映射回宿主原生权限协议。 |
| `PermissionRequest` | 对宿主即将询问权限的命令复用同一检查；明确危险的请求返回原生 deny，普通询问仍交给宿主。 |
| `UserPromptSubmit` | 识别 `$gstack-*` / `/gstack-*` 显式技能，并调用共享路由一次；路由提示以 `additionalContext` 注入当前回合。 |
| `Stop` / `SubagentStop` | 使用宿主 payload 的最后一段助手文本、当前会话技能和角色信息执行完成契约。未满足时返回原生 `decision: block`，避免把未完成的 QA、排障或审查宣布为完成。 |
| `SessionStart` / `SubagentStart` / `PostToolUse` | 注册统一事件入口，当前保持无副作用，为后续阶段保留稳定协议边界。 |

Hook 脚本位于各宿主的 `gstack-swarm/runtime/native-hook.mjs`，只负责转换宿主事件；权限、路由和完成规则仍来自 `runtime/core/`。Codex 和 Claude 分别安装自己的配置：

- Codex：`${CODEX_HOME:-~/.codex}/hooks.json`，清单为 `.gstack-swarm-codex-hooks.json`。
- Claude：`${CLAUDE_CONFIG_DIR:-~/.claude}/settings.json`，清单为 `.gstack-swarm-claude-hooks.json`。

配置采用合并写入，保留用户已有字段和其他 Hook。卸载只移除本项目清单中、且内容未被修改的 Hook；用户改动过受管 Hook 时会先停止并要求处理冲突。Skills、Agents、MCP、模型、供应商和已有 Antigravity 扩展不在本阶段覆盖范围内。

## 验收

```sh
npm test
```

测试覆盖 Codex/Claude 写入事件、`apply_patch` 多文件解析、权限请求、技能路由、Stop 阻断、配置合并、重复安装、用户配置保留、冲突检测和单端卸载。第三阶段没有实现第四阶段的共享看板、跨 CLI 自动派单或九专家并行调度。
