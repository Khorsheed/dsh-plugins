# Agent Note: 宿主 0.3.0-rc.2 能力盘点

Status: proposed

[English](2026-12-14-host-030-rc2-capability-review.md) | 中文

## Problem

npm 的 `latest` 与 `next` 都指向 `0.3.0-rc.2`（`3c8592f5417a`）。社区已经完成 alpha.1 适配并采用多项 alpha 能力，但 RC 又稳定了 Computer Use、新增活动条目操作、删除实验 rewind 包并退役旧 Computer Use bundle。新盘点必须区分已完成的 alpha 工作与真正的 RC 增量，不能把 alpha/RC 混合依赖或产品名称相似当成兼容证据。

## Proposal

按精确的 `dsh-v0.3.0-alpha.1..dsh-v0.3.0-rc.2` 源码差异，对照现有接缝台账和插件实现复核。可复现的兼容基线独立于新产品增量交付，能力去向如下。

### 结合官方现有能力

| 官方能力 | 社区消费方 | 接合方式与保留边界 |
|---|---|---|
| `conversation.session.panel.activity.item.actions` | `local-agent`、`room` | 通过 `ctx.slots.inject` 增加行尾第二操作，保留各条目已有 `goto` / `onStop` 的所有权，不再把第二个操作挤进导航。该槽不提供活动分组，不关闭 S27；`taskpilot` 不重复发布原生作业或子代理。 |
| 内置 Computer Use 与随发行版提供的 `cua-mcp` profile | `local-agent-claude-code`、`local-agent-codex`、`local-agent-kimi`、`local-agent-dsh`、`room` | 复用各 provider 已有 MCP 通道，为明确选择的成员提供桌面能力。必须有显式服务器授权、受限工作区、同意处理与授权证据；桌面能力不能变成所有成员或 Room 参与者的默认权限。 |
| Computer Use 应用活动与 Inspector | `eval`、`lab`、`gamedev-suite`、`dev-suite` | 用真实桌面交互和应用活动作为实验与验收证据。保留实验账本、环境指纹、领域编排和平台／安全验收；不另造 Slot inspector，不宣称支持官方未支持的桌面平台。 |
| 官方 Connectors 与 `cua-mcp` | `capability-catalog` | 通过官方服务器清单发现已配置的 Computer Use 服务器。保留凭据引用、逐工具授权与 preset 授权，不另建连接器清单；官方行没有同等过滤接口时，继续明确拒绝而不是绕过。 |
| 设备生命周期、SideChat、SDK preset、exec-host、源码行导航与 Forge | `mobile`、`quote`、`local-agent-dsh`、`lab`、`file-preview`、`worktrees` | 复验 alpha.1 已落地的接合，不重新实现。Mobile 仍需真机验收；SideChat 仍是可选实验能力；SDK serve/interrupt、持久文件历史和工作树管理仍由社区负责。 |
| IM 与 Office／文档能力 | `reader`、`library`、`canvas`、`room` | 继续此前已解锁的薄通道与文档摄入提案。它们不是 RC 新增能力；保留 Room 通知策略和 reader/library 的归一化文档模型。 |

### 启动此前受阻的工作

1. **外部成员桌面自动化。** Computer Use 已成为内置设置，`cua-mcp` 已成为随发行版提供且不带实验标记的 profile，可以启动探针。先证明 `initialize`、`tools/list`、同意、取消、工作区限制与一个真实桌面动作，再接入 provider。四家 provider 已有 MCP 传输，策略应共享而不是按 CLI 分叉。
2. **真实远程 SSH 实验。** Lab 的本机 exec-host 验证已完成，但外部主机、凭据、bootstrap、授权和证据取回尚未实测。Eval 随后复用 Lab 路径；Docker 指纹仍是独立语义。
3. **活动条目第二操作。** 用 RC 新槽实现一个现有单一 `goto` 无法承载的 Local Agent 或 Room 具体操作。不新建第二份活动注册表，也不把该槽当成 S27 分组。
4. **IM 与 Office 增量。** 这些 alpha 波次已解锁的工作仍可启动，但属于独立产品交付，不是 RC 兼容前置。

### 切换到官方接口

- 把所有解析到的公开 DSH 包（含 CLI、Web 前端、SDK 与传递可选 bundle）固定到 `0.3.0-rc.2`。Cordis、Loader、Include、Group、Cosmokit、Schemastery 从 alpha.4 固定值切到 RC 的正式发行版，不能让完整 `dsh` 运行时留在 alpha.1 而社区类型使用 RC。
- Quote 的可选 SideChat 精确 peer 对齐 `0.3.0-rc.2`。宽 peer 范围与有证据的 `minHost` 不变，只有验收后的 `verifiedHost` 前进。Mobile 与 Collaboration 在真机和实时多宿主验收前继续不标已验证。
- 旧 profile 若选择 `@deepseek-ai/dsh-cua-bundle`，迁到内置 `ui-cua.enabled` 或 `@deepseek-ai/dsh-web-app/cua.patch.yml`；删除 `@deepseek-ai/dsh-client-ui-rewind` 的 profile 与 import 引用。社区源码已无这两类引用，部署 profile 仍需执行官方迁移检查。
- Agent 创建继续使用 `ctx.agents`。RC.2 对旧声明式 `agents` 配置从校验失败放宽为警告忽略，但这不是恢复社区旧配置的理由。
- Local Agent / Room 的活动行操作是可选 RC 接口迁移。alpha 活动注册仍有效，因此它是独立 UI 增量，不是兼容基线阻塞项。

### 按等价能力退役代码，而非按名字退役整包

没有任何社区整包在 RC.2 下获得行为、持久化、授权和生命周期所有权完全等价的官方替代。尤其保留 `client-message-tools`、`local-agent-dsh-headless`、`taskpilot`、`mobile`、`quote`、`file-preview`、`capability-catalog`、`worktrees`、`context-lens`、`local-files`、`client-ui-voice-input`、`capture` 与 `ankh-guard`。

官方 rewind 自身已删除，不再可能替代 message-tools 的原位编辑、模型感知恢复或撤回历史；已有 `origin: 'rewind'` 会话仍作为普通历史读取。社区没有 rewind 集成需要迁移。

RC 只涉及局部或已经完成的退役：Mobile 自制二维码／登录和 Quote / Reader 失效侧聊桥已删除。SDK-preset 未来只收缩已覆盖的一次性／续接代码；File Preview 只在官方源码渲染等价处收缩；Connectors 旧管理路径只在凭据与逐工具策略等价后收缩。S8 仍禁止退役 serve/interrupt，S27 仍要求保留活动分组回退。

S2、S5、S7、S8、S10、S12–S15、S17、S19–S27 继续开放。RC 增加的是活动行操作槽，不是活动分组；LiveShare 只把新的 CUA 端点归为 owner-only，并未关闭 S24。本次 RC 差异不支持任何接缝退役。

### 交付顺序

1. 建立精确 RC 宿主构建、完整依赖固定、干净社区构建／测试与产物门禁。
2. 复验 SideChat 与活动组合，只推进有证据的 `verifiedHost` 标签。
3. 独立实现一个窄范围活动操作改进和一个 CUA-MCP provider 探针并分别验收。
4. 外部 SSH、IM、Office 作为独立产品增量评审交付。
5. 只有行为与数据所有权等价后才继续退役代码；盘点本身不部署、不发布。

## Alternatives considered

**沿用 alpha.1 lockfile 直接声明 RC 兼容。** 否决：SDK 的完整 `dsh` 依赖会拉入可选 bundle 和已退役 CUA bundle，局部 override 会形成 alpha/RC 混合运行时。所有解析到的公开包必须一起前进。

**在兼容基线里同时实现所有新接合。** 否决：桌面授权、远程凭据和产品 UI 都需要独立安全与行为验收。基线只含依赖与验证变更。

**按官方同名能力退役整包。** 否决：官方能力不替代社区持久历史、外部进程所有权、prompt 取消、编辑或领域工作流。Rewind 是被删除，不是新的替代者。

**把活动操作槽当成活动分组。** 否决：该槽只增加行尾控制，没有 `group`、`mergePriority` 或 `sourceActivityId` 语义，S27 继续开放。

## Acceptance criteria

- 精确 RC.2 宿主构建成功；社区 lock 不含 alpha.1、Cordis-alpha.4 或退役 bundle 解析；干净社区构建／测试通过。
- 每个推进 `verifiedHost` 的包，其 package.json 与双语 Compatibility 文案一致；Mobile 与 Collaboration 缺少真实验收时继续明确未验证。
- CUA-MCP 探针先证明协议启动与工具发现，再分别证明同意、取消、限制和受支持平台上的真实动作，然后才允许执行桌面操作。
- 活动操作使用公开 keyed 槽且不重复注册表；Quote 在标已验证前通过 RC.2 SideChat 浏览器流程。
- 没有具名等价证据就不删除插件或回退，接缝台账记录现有缺口全部继续开放。

## Risks

CUA 能操作真实桌面输入并读取应用数据，隐式成员授权或共享 Room 授权会造成安全回退。原生 helper 与权限会使启动更慢且依赖平台。SideChat 仍是可选能力，Remote / client 行为不能由类型检查推断。完整精确固定清单也必须在后续宿主标签重新生成，避免再次出现混合依赖图。
