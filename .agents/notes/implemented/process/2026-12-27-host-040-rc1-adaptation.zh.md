# Agent Note: 宿主 0.4.0-rc.1 适配

Status: implemented

[English](2026-12-27-host-040-rc1-adaptation.md) | 中文

## Problem

社区兼容基线停在 `0.3.0-rc.5`。npm `next` 已发布 `0.4.0-rc.1`，其 892 个非合并提交删除公开 API、改变 Workspace 持久化与会话搜索，并引入更严格的 Cordis 和 TypeScript 身份。部分钉版或只升依赖会验收混合运行时，也会漏掉浏览器与宿主生命周期破坏。

## Decision

固定精确的 `dsh-v0.4.0-rc.1` 标签（`a27af8b2726e`），为 449 个官方 DSH 发布包和 7 个共享运行时包生成 overrides 与发布时间豁免。Cordis 为 `4.3.0`；Loader、Include、Group 为 `1.3.0`；Timer 为 `1.4.0`；Cosmokit 为 `1.11.0`；Schemastery 为 `3.21.0`；OpenTelemetry 保持 `1.9.1`。CI 与发布使用同一标签。官方 peer 范围和 engine 上限允许 0.4，基于证据的 `minHost` 地板不变。

源码迁移覆盖升级指南和干净构建发现的全部直接命中：

- 6 处 `MessageSourceMap` 改到 `@deepseek-ai/dsh-llm/types`；155 个 Remote、UI Session 和认证关联服务键改为冒号形式。
- Dev Suite 删除已下架的 Workflow/Ralph 行，生成的白名单删除 `ralph`。
- Message Tools 从 Chat Node 推导未结束工具并保留旧 `legacy.runningCalls` 回退，使用新气泡宽度 token。Eval、Datasets 使用新 composer-overlay 布局。
- Room、File Preview、Local Files、Canvas 用共享 Session 投影读取替代已删除的 `client/directories` 导出；存在时优先 `session.workingDirectory()`，旧宿主不加载 RC 新增 helper。
- Collaboration、Game 读取旧 Workspace `path` 或新默认 Environment 主目录。Collaboration 与多宿主探针授权并消费 `session/searchStream`，聚合 NDJSON，读取 `hit.match.snippet`。
- 可选宿主 Remote 缺失时跳过业务面板。Agent 夹具使用 `enter` + `announce` 和统一工厂 `start(request)`。账户通知浏览器验收跟随官方插件管理页 DOM。

48 个已声明 `verifiedHost` 的包推进到 RC.1，并同步双语 Compatibility。Mobile、Collaboration 因真机与多宿主实测要求继续不标注。没有整包或既有接缝回退退役。[能力盘点](../../proposed/architecture/2026-12-27-host-040-rc1-capability-review.md)另行安排官方能力结合、新解锁工作和后续部分退役。

## Alternatives considered

**只固定直接导入的包。** 否决：Typert、Cordis、官方 peer 闭包与 SideChat 要求整个运行时同一版本。完整生成钉版集合避免混合宿主线。

**所有地方都使用新目录 helper。** 否决：`listedWorkingDirectory`、`resolveWorkingDirectory` 在 RC.5 不存在。共享状态兼容读取在使用新 Session 方法的同时保留现有 `minHost` 地板。

**把所有 `minHost` 推进到 RC.1。** 否决：旧宿主需要的生产回退仍保留。只有 `verifiedHost` 记录本轮验收。

**把新产品结合与整包退役并入基线。** 否决：SessionSearch、Code Viewer、CUA 扩展、多目录授权和队列恢复需要独立行为与安全验收。基线只包含依赖、兼容、报告、文档和验证改动。

## Consequences

锁文件中没有 RC.5 或旧 Cordis 解析。兼容报告显示 48 个 `current`，Mobile、Collaboration 因既定验收要求为 `behind`。过时的 Workflow/Ralph 组合行、点号服务键、Chat legacy 依赖、composer-overlay 属性和搜索专用 `openAt` 已删除。S2、S5、S7、S8、S10、S12–S15、S17、S19–S27 保持开放。

本改动不附带生产部署、npm 发布、镜像同步、分支推送或生产 Workspace-v3 迁移。新结合项由包 owner 在对等与安全检查后分增量推进。

## Testing

- 精确 RC.1 宿主在 Node 24.22.3 下通过全部 12 项构建门禁。全部 50 个社区包通过递归 TypeScript 检查和递归构建。
- 完整 `pnpm gate` 在 717 秒内通过全部 17 步，包括全量递归测试命令（553 秒）、脚本测试、全仓卫生、文档门禁、构建后面板检查与 44 个插件 tarball 验证。
- 聚焦证据包括 805 项 Room、112 项 Quote、657 项 Local Agent、63 项 Headless、1112 项可选 Remote、108 项 Collaboration、115 项 Game、263 项 Message Tools 测试。Basic 账户通知验收和 DSH 账户启动集成也分别在 DOM 选择器与时序调查后独立通过。
- 全仓卫生扫描 6628 个文件无问题；1034 份 Agent Note 通过格式和分类检查，1087 组双语文件保持一致。
