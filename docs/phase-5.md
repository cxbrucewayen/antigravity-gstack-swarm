# 第五阶段：安装生命周期

## 使用

首次安装或更新上游依赖仍走 `install.ps1 -Hosts agy,codex,claude` 或 `bash install.sh --hosts agy,codex,claude`。加 `-DryRun` / `--dry-run` 预览。只想更新本仓库的包时，在已有运行时上执行：

```sh
node scripts/hosts.mjs upgrade --hosts agy,codex,claude
node scripts/hosts.mjs rollback --hosts codex
node scripts/hosts.mjs uninstall --hosts claude
node scripts/hosts.mjs rollback --hosts claude
```

升级用当前源码、已有上游目录及其生成器；AGY 使用已生成的 `.agy/skills`。保留 `GSTACK_ROOT`、`CODEX_HOME` 和 `CLAUDE_CONFIG_DIR` 原值。卸载仍可用 `./uninstall.ps1 -Hosts codex` 或 `bash uninstall.sh --hosts claude`，不传宿主默认为 agy。卸载和回滚均拒绝 auto。

## 保护边界

- 三端分别记录受管文件及摘要。先生成并预检全部请求的包，再写入；同一宿主有独占安装锁。未登记的同名文件、受管文件被手改、路径越界或链接冲突会停止。旧版无清单的 AGY 或自定义扩展保留原目录，请先备份比对，再在干净目录安装。重复安装不会抹掉上次有效还原点。
- 每次有变化的发布或卸载，给每个变更宿主保留一个还原点。AGY 在插件的父目录，其他两端在各自配置目录，文件为 `.gstack-swarm-<host>-rollback.json`。其中可能包含原始配置，仅供本机保存，勿提交或分享。回滚先验证当前文件摘要，再恢复，成功后消耗还原点。文件发布遇到异常时，按相反顺序撤回已落盘的变更；进程强杀、断电不属于此保证。
- 卸载只删除受管包、角色与自身 Hook，保留用户文件、其他宿主、共享运行时、命令入口及项目账本。AGY 升级包含共享 Node 覆盖层；包回滚不撤回外部 Git、Bun、浏览器下载、编译产物、上游注册表、生成器与系统启动器。完整安装后的 doctor 等外部校验失败，可核对还原点再执行上述回滚。
- 多宿主安装中如已有可用的 AGY，原先的复用模式继续保留该插件。要显式更新其受管包用 upgrade。

## 验收

`npm test` 在独立临时目录模拟上游输出。CI 在 Windows、Ubuntu 和 macOS 各自执行同一套测试，覆盖原生入口、幂等、篡改保护、发布中断、升级回退、卸载恢复及跨宿主隔离。Windows 另测 PowerShell，Bash 测试包含脚本解析和不落盘预览。真实操作系统的验收以各平台运行结果为准，测试不下载模型或改动用户的全局安装。
