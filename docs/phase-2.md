# 第二阶段：三宿主安装与原生技能、角色

目标是让三个宿主各用自己的发现机制。保留 Antigravity 的插件、规则、Hook、`/swarm` 和已有运行时。Codex CLI 与 Claude Code 使用原生技能及自定义角色；第三阶段再将生命周期 Hook 合并到各自原生配置。原生角色是可选的岗位说明，不代表已经启动一支团队。

| 宿主 | 入口 | 安装位置 |
| --- | --- | --- |
| Antigravity (`agy`) | `/swarm` | `~/.gemini/config/plugins/gstack-swarm` |
| Codex CLI (`codex`) | `$gstack-swarm` | `~/.agents/skills/gstack*`；`${CODEX_HOME:-~/.codex}/agents/gstack-*.toml` |
| Claude Code (`claude`) | `/gstack-swarm` | `${CLAUDE_CONFIG_DIR:-~/.claude}/skills/gstack*`；同一配置根下的 `agents/gstack-*.md` |

## 选择安装目标

使用 Node.js 22，在仓库根目录执行。Windows 使用 PowerShell 7 和 Git for Windows，macOS/Linux 用 Bash。需另行准备所选客户端和登录凭据。上游文档生成需要 Bun；复用现有安装时可用 `BUN_EXE` 指定实际可执行文件。

| 目标 | Windows | macOS / Linux |
| --- | --- | --- |
| 仅查看自动检测结果及目录 | `.\install.ps1 -Hosts auto -DryRun` | `bash install.sh --hosts auto --dry-run` |
| 保留现有 AGY，增加两个 CLI | `.\install.ps1 -Hosts codex,claude` | `bash install.sh --hosts codex,claude` |
| 只增加一个 CLI | `.\install.ps1 -Hosts codex` | `bash install.sh --hosts claude` |
| 明确选择三端 | `.\install.ps1 -Hosts agy,codex,claude` | `bash install.sh --hosts agy,codex,claude` |
| 默认，只安装或更新 AGY | `.\install.ps1` | `bash install.sh` |

- `auto` 单独使用，查找 PATH 中的 `agy`/`antigravity`、`codex`、`claude`；不执行这些客户端。未检测到时请显式选择。预览只检查目标、路径和运行时策略，不生成文件、不联网，也不预判全部文件冲突。
- `bootstrap`：全新环境通过原安装脚本准备共享 GStack、依赖、二进制和命令入口。仅选择 CLI 时不部署 AGY 插件、不注册 AGY Hook。跳过浏览器下载沿用 `-SkipBrowserDownload` 或 `SKIP_BROWSER_DOWNLOAD=1`。默认运行时在 `~/.gemini/gstack`，可通过绝对路径 `GSTACK_ROOT` 指定。
- `reuse`：只加 CLI 时复用已有的上游生成器；三端一起选且已有插件和生成器时也走这一分支。跳过 Git 更新、重新编译和替换插件或全局启动器。仅选择 AGY 进行升级仍执行[增强版保护](./phase-1.md)。复用需要已有依赖及所需二进制；缺失时先检查原运行时，不要通过卸载增强版解决。
- 各 CLI 独立运行上游的 `gen-skill-docs.ts --host ... --out-dir ...`。目录、frontmatter、调用名、Codex 的 `agents/openai.yaml` 和 Claude 的分节链接指向正式安装位置。保留上游技能自带的元数据与资源，生成文件优先；同名自研技能优先。实际数量取决于上游版本和宿主。原生生命周期 Hook 属于第三阶段，见[第三阶段 Hook 适配](./phase-3.md)。

## 使用与验证

新开会话，先试只读任务：

```text
$gstack-swarm 只列出当前项目的验收范围与建议角色，不修改文件
/gstack-swarm 只列出当前项目的验收范围与建议角色，不修改文件
```

第一条用于 Codex，第二条用于 Claude。按需使用 `gstack-investigate`（根因排查和三次熔断）、`gstack-test-designer`（双遍盘点、封板）、`gstack-qa-tester`（本地和部署后从零验收），调用前分别加 `$` 或 `/`。上游技能同理，如 `$gstack-review` 和 `/gstack-review`。

14 个原生角色统一使用 `gstack-` 前缀：`coordinator`、`pm-ceo`、`ux-designer`、`architect`、`fe-dev`、`be-dev`、`fullstack-dev`、`test-designer`、`qa-tester`、`debugger`、`reviewer-cso`、`captain-ship`、`prod-tester`、`monitor`。可明确要求“使用 gstack-architect 只读检查模块依赖”。实际委派遵守客户端能力和用户权限。

两个 CLI 各有一份小型 Node 入口，复用共享二进制，但使用本仓库的锁和矩阵实现，不依赖旧版全局启动器是否认识 `--host`。以 Codex 为例，在项目根目录运行：

```sh
node "$HOME/.agents/skills/gstack-swarm/runtime/gstack.mjs" swarm-lock check --host codex --role qa-tester --file src/main.ts
node "$HOME/.agents/skills/gstack-swarm/runtime/gstack.mjs" test-matrix help
```

在无项目特例时，第一条预期返回 `allowed: false`、退出码 1；第二条列出命令。Claude 使用其技能目录下相同入口和 `--host claude`。**这是显式检查，不会自动阻止宿主写文件。** 同一项目共用 `.gstack/qa-matrix.json`，请串行登记；角色锁和会话冻结按宿主隔离。当前阶段没有新增跨 CLI 派单、共享看板或九专家调度。

## 重装与单端移除

每个 CLI 在技能根目录保存 `.gstack-swarm-<host>.json`，记录角色根目录和逐文件摘要。安装器先生成并检查全部选中的 CLI，再写入。遇到未登记的同名文件、同名技能目录、受管路径中的链接或手工修改的受管文件会停止。请比对提示中的路径，先保留自己的版本再处理冲突。安装和移除时保持相同的配置根目录；不要手动删除清单或同时运行多个安装器。

```powershell
.\uninstall.ps1 -Hosts codex
```

```bash
bash uninstall.sh --hosts claude
```

仅移除指定 CLI 的受管文件，保留用户附加文件、其他宿主、共享运行时和项目账本。卸载需显式指定宿主名，不接受 `auto`。**无参数卸载仍以 AGY 为目标**：若当前配置下还有 CLI 清单，保留共享运行时和命令入口；否则沿用原清理行为。不要对增强版执行无参数卸载。

## 开发验收

`npm test` 在临时目录验证宿主解析、两个原生包、冲突保护、重复安装、单端移除、锁和 QA 命令，以及原 Antigravity Hook。测试使用模拟的上游输出，不调用模型。真实安装可在新会话检查工具目录；上游计数随版本变化，不将固定技能总数作为通过条件。
