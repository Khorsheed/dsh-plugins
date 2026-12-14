# 宿主 0.3.0-rc.2 SideChat 与 CUA-MCP 验收 — 2026-12-14

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-rc2-adaptation` · 宿主：`0.3.0-rc.2`（`3c8592f5417a`）

## 环境与入口

- 使用独立的 rc.2 宿主工作树和隔离 DSH_HOME，不连接生产 3080，不读取真实模型凭据。
- Quote 由当前源码构建、打包并安装到隔离 profile；官方 `@deepseek-ai/dsh-client-ui-sidechat` 固定为 rc.2。模型为官方 `llm-mock` 的固定回复 `RC2 SideChat selection fixture`，不是一次真实模型问答。
- CUA-MCP 使用独立的临时 Harness home 与 workspace，通过 stdio 发送真实 JSON-RPC 请求；没有执行桌面动作。
- 所有临时实例、目录与令牌均在验收后关闭或删除，令牌不写入本文。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| 宿主构建 | 精确 rc.2 标签完整构建 | 通过 | 11 个 gate 全部通过，含 Host / Client 编译、bundle、Desktop、Web 与聚合检查 |
| 依赖一致性 | 不混用 alpha.1、Cordis alpha.4 或已退役 bundle | 通过 | 444 个公开 DSH 包及 CLI / Web 固定到 rc.2；锁文件旧版解析与 `cua-bundle` / `rewind` 残留均为 0；SDK、Device Hub、exec-host、SideChat 均只有 rc.2 |
| CUA-MCP 启动 | 能完成 MCP initialize 与工具发现 | 通过 | `tools/list` 返回 `cua_get_api_reference`、`cua_run_code`、`cua_reset`，进程正常退出 |
| 固定回复 | 新会话实际生成可划选回复 | 通过 | Mock model 回复出现在真实 Chromium 会话中，鼠标划选文本逐字一致 |
| 社区选区菜单 | 一个社区菜单承载当前会话、侧聊和复制，不重复官方胶囊 | 通过 | 菜单依次显示“引用到当前会话 / 引用到侧边对话 / 复制”，未出现官方 `data-selection-action-bar` |
| 侧聊中的社区引用 | 创建官方子会话并保留社区引用格式 | 通过 | 官方右侧栏打开，子会话输入框出现 `引用「RC2 SideChat selection fixture」`，未自动发送 |
| 侧聊回复回主会话 | 官方回流入口仍可用 | 通过 | 发送固定侧聊回复后点击“引用到主对话”，主会话 composer 实际出现该回复与移除引用操作 |
| Quote 分发 | 浏览器使用当前构建的 tarball，而不是旧 lib 或源码 link | 通过 | `pack-all-dist --only quote` 通过，隔离 profile 从该 tarball 安装 |
| 兼容报告 | alpha 必须排在后续 RC 之前 | 通过 | 独立 fixture 将 `0.3.0-alpha.1` 最低版本对 `0.3.0-rc.2` 报告为 `behind`，不再误报 `ahead` |

## 尚未验收 / 边界

- CUA-MCP 只验证协议启动和工具发现；未调用 `cua_run_code`，未验证真实桌面动作、应用同意、取消或工作区逃逸，也未实现社区 provider 适配。
- 未验证物理 iPhone、实时多宿主协作、外部 SSH、IM、Office 或真实公网隧道；Mobile 与 Collaboration 不因此标记已验证。
- SideChat 仍是可选实验插件。本文不主张退役 Quote、Message Tools、Local Agent、Headless、TaskPilot 或 File Preview。
- 未部署 3080、发布 npm 或推送分支。
