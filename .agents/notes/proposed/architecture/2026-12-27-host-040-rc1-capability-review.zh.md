# Agent Note: 宿主 0.4.0-rc.1 能力盘点

Status: proposed

[English](2026-12-27-host-040-rc1-capability-review.md) | 中文

## Problem

社区基线固定在 `0.3.0-rc.5`（`42235f1263a2`），npm `next` 已指向 `0.4.0-rc.1`（`a27af8b2726e`），`latest` 则为 rc.5。精确 RC 差分包含 892 个非合并提交、28 篇升级指南、13 个新增包和 8 个删除包，涉及 Workspace 持久化、Chat 快照、会话搜索、Cordis 关联服务键和多个客户端公开面。只升依赖会漏掉运行时破坏；只按产品名称判断又会误删社区持有的持久化、授权和生命周期职责。

## Proposal

按精确的 `dsh-v0.3.0-rc.5..dsh-v0.4.0-rc.1` 差分审查全部 50 个社区包与接缝登记处。兼容基线与产品接入分开落地。将包含 CLI 和 Web 前端在内的 449 个官方 DSH 发布包，以及 Cordis、Loader、Include、Group、Timer、Cosmokit、Schemastery 固定到同一宿主标签。

### 与官方能力结合

| 官方能力 | 社区消费方 | 接合方式与保留边界 |
|---|---|---|
| `ctx.sessionSearch`、`session/searchStream` 与默认 SQLite 提供方 | `personal-workbench`、`collaboration`、`room` | 接入带流式摘要和精确高亮的排序子串搜索。保留 owner 可见会话过滤、逐命中授权、安全摘要读取和归档策略。搜索提供方不负责调用方授权，也不替代领域历史读取。 |
| 根作用域 `code.viewer` 工厂 | `file-preview`、`local-files` | 在现有社区页面中用共享只读 CodeMirror 渲染合适的源码。保留持久回合文件、shell 写入采集、冷历史、diff 历史、任意预览根目录和已获 owner 决策的独立 File Preview 页面。 |
| 输入候选刷新、自定义图标与 `client-input-trigger` | `quote`、`room`、`mobile` | 增加实时候选刷新和声明式引用图标。自定义组合在服务旁继续挂载菜单。保留 Quote 的 codec、带来源纯文本回退、删除保护和非聊天选区。 |
| `session/resumeQueue` 与可续接 child 的 inbox 控制 | `room`、`taskpilot` | 对合适的原生 Session 使用官方幂等唤醒，不额外插入消息。一次性与冷的外部 CLI child 继续走社区执行和恢复路径。 |
| `cuaPrograms.registerExtension`、`release`、`releaseInputs` 与 CUA runtime skill | `personal-workbench`、`lab`、`eval`、`gamedev-suite` | 用显式初始化器和生命周期清理增加私有桌面证据工具。保留授权、工作区约束和实验证据所有权。删除 Workbench 指南文案前先核对官方 API 目录。 |
| Workspace Environment 与显式 `hostId` 文件坐标 | `collaboration`、`room`、`lab`、`eval`、`file-preview`、`local-files` | 从兼容的主目录读取，逐步演进到经过验收的多目录、远程宿主资源处理。不得隐式扩大现有文件授权。 |
| `pluginNavigation.openSection`、`openItem`、`openBundle` | `capability-catalog`、`local-agent`、`ankh-guard` | 设置和诊断动作通过公开导航服务深链，替代 DOM 定位；服务缺失时继续隐藏对应动作。 |
| `progress-updates`、聊天 Markdown 选区与 Typert API extractor | 各模式包、`quote`、`capability-catalog` | 文案一致时复用官方进度提示；用 DOM 回退保留更丰富的 Markdown 选区；评估用源码 API 证据支持目录和插件工程诊断。API extractor 不等于独立 Typert 生成器。 |
| 扩展后的 SDK query、原生命令、审批和用户问答 | `local-agent-dsh`、`local-agent-dsh-headless` | 扩展同 preset SDK parity 测试并复用已覆盖的原生交互。SDK 仍无 prompt-cancel 或 session-close，社区 serve/interrupt wire 保留。 |

### 之前受阻、现在可启动的工作

1. **多目录、多宿主 Workspace 项目。** Collaboration 与 Lab/Eval 的下一增量可基于 Environment 资源、`WorkspaceLocation` 和 `exec-host-policy`。在多目录授权和远程文件预览独立验收前，维持当前主目录授权行为。
2. **私有桌面证据工具。** 启动 Lab/Eval CUA 扩展，通过官方程序运行时记录目标和结果。启用前证明授权、取消、销毁和一个真实受支持平台动作。
3. **owner 作用域的全历史 Personal Agent 搜索。** 只有在 `sessionSearch` 证明 owner 过滤、安全消息摘要、分页和索引未完整报告等价后，才替换有界的 `sessionQuery.searchSessions` 路径。现在已有 CJK 子串匹配和排序高亮。
4. **原生可续接 child 的队列恢复。** 将合适的 Room、TaskPilot 唤醒路径迁到 `resumeQueue`，再用真实冷/热 child 测试删除已被覆盖的本地重复唤醒逻辑。外部一次性 provider 保留现有恢复。
5. **更丰富的实时引用选择。** 为 Quote、Room 增加可刷新项目/会话候选和声明式图标，并评估官方 Markdown 选区用于引用。它们是产品增量，不是 RC 基线前置条件。

### 切换到官方接口

- **依赖与声明：** 固定完整 RC.1 闭包，更新 CI/发布标签，在 engines 和官方 peer 范围中允许 0.4，重新生成锁文件和官方工具清单。基于证据的 `minHost` 仍是地板；验收后只推进 `verifiedHost`。
- **LLM 声明：** Ankh Guard、Worktrees、Game、Room（两处）和 Message Tools 的 `MessageSourceMap` 改合并到 `@deepseek-ai/dsh-llm/types`。
- **Cordis 键：** 关联的 `remote.*`、`uiSession.*`、`connection.authentication` 服务键改为冒号形式；属性访问仍用点号。`std:timer` 与共享运行时家族一起钉版。
- **可选 Remote 与 Agent 测试夹具：** 宿主 Remote 缺失时跳过业务面板；Agent 夹具改用 `enter` + `announce`，工厂改为统一的 `start(request)` 生命周期。
- **已删除包：** 删除 Dev Suite 的 Workflow/Ralph 行和生成的 `ralph` 白名单项。其他被删除的 Workflow、agent-presentation、tool-exec-host 包没有社区挂载点。
- **Chat：** 从当前 Chat Node 推导未结束工具，同时保留旧 `legacy.runningCalls` 回退；使用新的用户气泡宽度 token。
- **Session 目录：** Room、File Preview、Local Files、Canvas 删除对已下架 `api-session-controller/client/directories` 的导入，改用共享状态兼容读取。存在时优先调用 `session.workingDirectory()`，保留旧投影回退，不让旧宿主加载 RC 新增的目录 helper。
- **会话视图：** Eval、Datasets 用官方 flex 和负 margin 布局替换已删除的 composer-overlay 属性。
- **会话搜索：** 授权 `session/searchStream`，多宿主探针消费 NDJSON 帧，保留 `archived: 'include'`，读取 `hit.match.snippet`，删除只为搜索设置的 `openAt`。
- **Workspace：** Collaboration、Game 和 Mobile 验收代码读取旧 `path` 或新默认 Environment 主目录。Workspace v3 和新 Session 事件使首次启动后不能原地降级；验收前备份，并使用独立 RC home。
- **需要复验但不做机械改写：** 压缩压力/默认值变化、Job detach 事件、SDK 原生交互、输入/命令服务拆分、PTC scoped REPL 收敛、显式远程文件坐标。现有源码没有命中已删除的 Agent carrier、parent-options、Forge、JobRegistry 子类或 PTC 配置 API。

### 退役代码，而不是按名称相似退役整包

没有任何社区整包在 RC.1 拥有行为、持久化、授权和生命周期所有权均等的官方替代。保留 `personal-workbench`、`room`、`local-agent-dsh-headless`、`taskpilot`、`mobile`、`client-message-tools`、`file-preview`、`local-files`、`capture`、`capability-catalog`、`worktrees`、`context-lens`、`collaboration`、`ankh-guard`。

本基线只退役过时代码和配置：Workflow/Ralph 组合行、陈旧白名单项、点号关联键、对 Chat legacy 的依赖、composer-overlay 属性和搜索专用 `openAt`。后续部分退役候选包括：`code.viewer` 对等后的自定义源码渲染、owner 作用域 `sessionSearch` 对等后的 Workbench 有界搜索、官方 skill 对等后的重复 CUA 文案、Markdown 对等后的 Quote DOM 选区读取，以及可续接 child 验收后的原生队列唤醒重复逻辑。

S2、S5、S7、S8、S10、S12–S15、S17、S19–S27 保持开放。RC.1 仍缺少适用于持久冷历史的 bash 路径上报、独立 Typert 生成、wire 级 SDK prompt cancel、注册期 Skill `source` 校验、保留 surface 的恢复投影、工具来源 schema、非二元 Agent 状态、公开 catalog-child 与 Zstandard/preset projection 入口、插件事件转发、preset guide、公开 turn 滚动、最后回复回退、原始 HTTP fetch 选择、标准工具执行区间、共享 CLI 授权和活动归并。

### 交付顺序

1. 建立精确 RC.1 宿主构建、依赖钉版、干净的社区 build/test 与产物门禁。
2. 只落地升级指南和源码差分要求的迁移，并为 Chat Node、Workspace Environment、流式搜索和服务键补聚焦测试。
3. 只为社区门禁覆盖的包推进 `verifiedHost` 和双语 Compatibility；Mobile、Collaboration 继续分别接受真机和多宿主实测门禁。
4. SessionSearch、Code Viewer、CUA 扩展、队列恢复和输入改进由包 owner 分增量实施，并做行为与浏览器验收。
5. 只有具名对等证据齐备后才删除重复行为。本盘点不附带部署、发布或生产 Workspace-v3 迁移。

## Alternatives considered

**因为 rc.5 是 `latest` 而停留。** 否决：用户要求的新 RC 已发布在 `next`，精确 Git 标签存在，宿主完整构建可复现。基线固定标签而非移动的 dist-tag。

**把每个官方同名能力都当成整包替代。** 否决：新的官方能力不提供社区插件的持久台账、成员授权、外部 CLI 所有权、任意预览、移动端呈现或守卫证据。

**在基线中一次迁移全部多目录授权。** 否决：把单一主目录改为资源列表会扩大授权模型。先保持现有行为，再独立验收多目录授权。

**在基线中实现全部结合项。** 否决：产品 UI、远程授权、桌面自动化和数据所有权变化需要独立验收。基线只包含依赖、兼容、报告、文档和验证改动。

## Acceptance criteria

- 精确 RC.1 宿主通过全部 12 项构建门禁，社区锁中没有 RC.5 或旧 Cordis 解析，干净的社区 build/test 通过。
- 每项直接升级指南命中都已迁移或明确记录为未命中；Chat、Workspace、搜索和权限聚焦测试通过。
- 每个推进 `verifiedHost` 的包都有同步的 package.json 和双语 Compatibility；Mobile、Collaboration 未经真实验收则明确保持未验证。
- 没有具名对等证据就不删除包或回退；接缝登记处记录仍开放的缺口。
- 产品结合与部分退役分别具备行为、授权、生命周期以及必要时的浏览器验收。

## Risks

Workspace v3 会重写旧宿主拒绝的持久状态，验收需要隔离 home 和备份。流式搜索同时改变传输和授权名称。关联服务兼容规范化是临时的。压缩默认值可能在无编译错误的情况下改变 token 与成本行为。CUA 扩展和远程文件跨越进程与机器信任边界。混用 latest/next 或部分钉版会验收一个与被审查对象不同的运行时。
