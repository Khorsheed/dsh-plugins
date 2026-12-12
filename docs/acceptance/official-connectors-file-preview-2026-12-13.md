# 官方 Connectors 与 File Preview 验收 — 2026-12-13

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-alpha1-waves` · 宿主：`0.3.0-alpha.1`（`741a7ae1a55f`）

## 环境与入口

- 实例：`http://127.0.0.1:49186`。隔离 DSH_HOME 与工作区，启用官方支持的 HMR；令牌不写入本文。
- 同时挂载官方 Connectors、能力目录和 File Preview，使用本机 MCP fixture，不调用外部服务或真实模型。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| 官方清单 | `watchServers` 提供真实服务器行，并立即释放 watcher | 通过 | 快照报告 `discovery: 'official-connectors'`，列出 `official-acceptance` |
| 官方启停 | 按 row id 与最新 revision 启停 | 通过 | 禁用后快照为 `enabled: false`，重新启用后恢复；实例启用 HMR，不复用已释放的服务对象 |
| 官方工具发现 | 使用 manager 的真实 `probe`，不套用旧 Settings 迁移就绪条件 | 通过 | 返回 `add`、`credential`、`admin.reset` 三项，且 `closeConfirmed: true` |
| 页面一致性 | 官方 Connectors 与社区授权看到同一服务器及工具 | 通过 | 「插件 → 连接器」出现 `official-acceptance`；「设置 → 工具与技能 → 工具」显示「3 个工具 / 启用」 |
| 状态归属 | 官方 profile 行不被旧迁移回滚 | 通过 | 单独记录 Connectors 生命周期与旧 migration 标记；工具写入后仍保留 |
| 旧能力回退 | 旧迁移的逐工具回退保留，官方新增行不假装可过滤 | 通过 | 原 manager 迁移、执行、重启与过滤测试通过；官方新增行逐工具禁用明确拒绝并要求现有兼容桥 |
| 脱敏 | 不向浏览器返回凭据或凭据引用 | 通过（单元） | 旧引用保留，URL/env/header 中假密钥与引用均不出现在快照 |
| File Preview | 官方正文能力不覆盖完整持久历史时不强行替换 | 通过 | 250 项通过、1 个既有条件跳过；行导航继续走官方支持的预览，持久产物、Shell 写入、冷历史和 diff 留在共享正文层 |
| 包验证 | 受影响包构建、测试、打包 | 通过 | 能力目录 324 项、File Preview 250 项；`pack-all-dist --only capability-catalog,file-preview` 通过 |

## 已知限制

- 官方 Connectors 的 OAuth 与真实第三方账号未验收；这里验证的是本机 stdio MCP 生命周期、清单、启停和工具发现。
- 官方新增行的逐工具禁用没有同等原生接口，本波明确拒绝，不声称已过滤。旧迁移服务器继续走原兼容回退，不能把这项限制误读成所有过滤已迁移。
- File Preview 没有按“官方已有 renderer”而整体退役；官方页面尚不同时覆盖持久产物、Shell 写入、冷历史与 diff。
- 未升级基线、部署 3080 或发布 npm。
