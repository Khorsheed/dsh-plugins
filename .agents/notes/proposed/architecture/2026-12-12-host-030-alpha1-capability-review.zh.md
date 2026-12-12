# Agent Note: 宿主 0.3.0-alpha.1 能力盘点

Status: proposed

[English](2026-12-12-host-030-alpha1-capability-review.md) | 中文

## Problem

`dsh-v0.3.0-alpha.1` 改变了 SessionData 所有权、Session 状态读取、Agent 创建、执行主机命名和会话面板活动，也带来官方浏览器配对、设备管理、侧聊、回退、SDK preset、远程执行、计算机操作和开发者检查能力，与社区既有计划重叠。只升依赖会漏掉已删除 API；只看名字做产品评审，又会误删官方明确不覆盖的社区行为。

## Proposal

以 `dsh-v0.2.3-alpha.4`（`da0d9842537f`）为基线审查精确的 `dsh-v0.3.0-alpha.1` 标签（`741a7ae1a55f`），覆盖升级指南与 561 个非合并提交。把工作分为结合官方能力、启动此前受阻的工作、切换接口和退役。兼容基线独立落地；删除旧路径前必须证明行为和数据所有权等价。

### 结合官方能力

| 官方能力 | 社区消费方 | 结合方式与保留边界 |
|---|---|---|
| `client-remote-connection` 与 `device-hub` | `mobile` | 把扫码登录、配对审批、逐设备退出和浏览器在线状态交给随 Web 发布的能力。保留自适应移动界面、可选 iOS 壳、Quick Tunnel/命名隧道守护和原生桥。官方远程连接不提供隧道或 APNs。 |
| `sessionPanelActivities` | `taskpilot`、`local-agent`、`room` | 以 running、attention、waiting 状态发布外部 CLI 与房间工作，并接停止和导航。保留外部运行所有权、详细轨迹与 `api-session/status` 列表租约。客户端活动服务不改变宿主二元 `AgentStatus`。 |
| 可选 `client-ui-sidechat` | `quote`、`reader` | 安装该实验插件时复用官方侧聊创建、选区动作、状态行与回复带回主会话。保留通用文档选区、第三方引用动作及未安装时的降级；不再造社区 SideChat 核心。 |
| `sdk-preset` | `local-agent-dsh`、`local-agent-dsh-headless` | 验证官方一次性/续接使用随 Web 发布的 preset 及已记录 preset 恢复。保留社区自定义 preset、流式镜像、按请求选择 preset 和中断，直到逐项覆盖。SDK 仍无 wire 级 prompt 取消。 |
| `exec-host`、SSH bootstrap、沙箱与文件复制 | `lab`、`eval` | 用托管 Node/ripgrep 安装、受限执行、取消和上传/下载证据构建低权限远程实验单元。保留实验台账与持久报告；官方没有远程常驻进程监督。 |
| Connectors MCP 导入 | `capability-catalog` | 合适处复用 Codex/Claude Code 发现与官方 manager。保留含凭据导入、逐工具过滤、preset 授权和旧桥回退。实验导入器会丢弃 header、环境变量、OAuth 与工具 allow/deny 列表。 |
| Forge 评审与 Session 文件导航 | `worktrees`、`file-preview`、`quote` | 把合适的评审导航与源码行打开交给官方表面。保留 Git/worktree 管理、持久逐回合文件历史、任意预览根目录和通用引用锚点。 |
| Computer Use 与 Inspector | `eval`、`gamedev-suite`、插件工程验收 | 用真实桌面交互、应用活动、CPU profile 与 Slot 检查作为验收证据，不替代领域编排，也不另造 Slot inspector。这些包是实验能力，需独立安全与平台验收。 |

### 启动此前受阻的工作

1. **移动设备生命周期。** 用一次性官方 QR/配对和逐设备撤销替换旧的进程 token 可复用二维码及 handshake 中 `devicePairing: false` 的报告。隧道专属控制经 `settings.remoteConnection.extensions` 加入，不再维护第二个连接设置页。
2. **远程 lab/eval 执行。** 以显式 `host` 目标启动推迟的 SSH 实验探针。新托管 bootstrap、沙箱执行和文件复制进度让探针具备实际价值；证据所有权、主机授权与非受监督进程仍单独验收。
3. **SDK 一次性迁移。** 按既有 M1 在 `sdk-preset` 上验证，再只缩减已覆盖的一次性/续接路径。S8 未关闭前不删除 `serve`；仅随附声明和每进程一个默认值不是家族完整 preset 模型。
4. **IM 薄通道。** alpha.4 的解锁仍可用：在官方 IM 生命周期、历史、回执和适配器上实现 `dsh-im`，社区只增加 Room 通知策略与资源授权。这不是 alpha.1 新交付，且不得另造传输或转发未过滤过程流。
5. **Office/文档摄入与来源回跳。** 继续 reader/library/canvas 的 Office 集成，并用新只读源码预览的 `sourceLines` 导航补齐合适的引用/文件回跳。转换和行导航都不提供 reader 的归一化文档模型或持久文件 diff。

### 切换到官方接口

- **依赖基线：** 所有解析到的官方包与 Cordis/Loader/Include/Group/Cosmokit/Schemastery 家族钉到 `0.3.0-alpha.1` / alpha.4。manifest 的 engine 与 peer 范围允许 0.3，但不把 `verifiedHost` 当成抬高 `minHost` 的理由。
- **SessionData 生命周期：** 每个直接 `ArraySessionData` 构造都传入创建它的 `sessionData` 服务；测试夹具用 `MemorySessionDataService` 绑定。服务绑定的数据不能被替代 provider 收养，也不能在 provider 过期后 fork。
- **Session 状态与投影：** 在 projection registry 前挂载 `sessionData`，用 `getState(s)`、`getProjections` 和 `getProjectionsFromCache` 替换已删除的状态/检查点/缓存调用，并处理逐 key 停止状态元数据。批量变更帧携带最终日志水位，不再每成员一帧。
- **执行主机：** 新远程执行使用 `execHosts`、`toolExecHosts`、`host`、`exec.host`、`setHosts` 与 `dsh-*-exec-host` 命名。不把 eval 领域中的普通单词“environment”一并机械替换。
- **Agent 创建与子代理：** 使用 `ctx.agents`，不再调用已删除的 AgentLoop 工厂方法或声明式 `agents` 行。未来本地可续接 provider 声明 `continuable` 与 `inheritsParentContext`；当前外部 CLI provider 仍是外部一次性运行。
- **工作目录与活动：** 确认自定义组合从基础 bundle 继承 `working-directory-context`。新的活动贡献使用 `sessionPanelActivities.register`，不再用已删除的 `sessionActivities.registerSource`。
- **选区与消息动作：** 普通聊天选区/动作迁到官方 interaction 和用户动作槽。保留 quote 的非聊天表面，以及 message-tools 的行内编辑、模型选择、撤回历史与恢复角色回退。

### 退役代码，不按名字退役整包

没有任何社区整包在 alpha.1 有行为与数据所有权等价的官方替代。以下仅在指定 parity 检查通过后允许部分退役：

- `mobile`：官方 QR、配对、撤销和隧道扩展经浏览器验收后，删除自制二维码签发与重复连接设置。保留移动呈现、隧道守护和原生桥。
- `quote`：官方选区和侧聊 parity 后，删除自定义 Chat 选区遮蔽/codec 与过时侧聊宿主桥。保留通用选区与贡献动作。
- `client-message-tools`：普通克隆渲染可缩减，但不能用实验 rewind 替代整包。rewind 会 fork 并归档源会话、不回填 composer，也没有恢复或行内模型感知编辑。
- `local-agent-dsh-headless`：SDK-preset parity 后删除已覆盖的一次性/续接代码；保留 serve 与中断 wire。
- `taskpilot`：活动面板 parity 后删除重复的原生 job/subagent 摘要；保留外部 CLI 轨迹与控件。
- `capability-catalog`：只退役官方流程能完整保留凭据与逐工具策略的导入/管理路径。
- `file-preview`：仅在官方源码预览覆盖的场景删除自定义渲染；保留持久产物枚举、shell 写入采集、冷历史与 diff 历史。

不因名字相似退役 local-agent providers、`client-session-title-edit`、`local-files`、`context-lens`、`client-ui-voice-input`、`capture`、`worktrees`、`ankh-guard` 或领域套件。官方 rewind 也不回滚文件系统修改，与 lab 的 Git 检查点无关。

### 保留未闭合接缝

S8、S10、S12、S13、S14、S15、S17、S19、S20、S21、S22、S23、S25、S26 保持开放。JSONL 包仍没有可独立加载的编译版 Zstandard 导出，preset registry 仍无公开 `./session` 入口。S12 投影仍取代而非加入 surface 节点成员。S14 新增的是客户端 attention 投影，不是宿主 awaiting-input 状态。S2 的持久 shell 写入覆盖保留。S5 与 S7 不变。

### 交付顺序

1. 建立精确的 alpha.1 宿主构建和社区干净依赖/构建/测试基线。
2. 用真实生命周期测试完成 SessionData、状态、manifest 与组合迁移。
3. mobile、活动、选区和源码导航按 owner 包独立接入。
4. 先做 SDK-preset、exec-host、Connectors 与 rewind parity 探针，再删除旧行为。
5. IM、Office、Computer Use 与远程实验作为独立验收的产品增量，本次盘点不直接切生产。

## Alternatives considered

**只升 lockfile 就宣布兼容。** 否决：SessionData 构造器和状态/缓存 API 在运行时发生变化，必须通过干净跨宿主构建找全调用方。

**凡有官方同名能力就退役整包。** 否决：rewind、sidechat、Connectors 与 Computer Use 是可选或实验能力，并明确不覆盖社区的持久化、编辑、策略、传输或工作流要求。

**在基线波次实现全部结合项。** 否决：认证、远程执行、SDK preset 和产品 UI 替换需要独立验收，混在基线里会让回归无法隔离。

**等稳定宿主再适配。** 否决：精确标签和独立构建的检出能提供可复现证据，且不要求部署或发布 alpha。

## Acceptance criteria

- 精确 alpha.1 宿主完成安装和构建；社区工作区干净构建与全量测试通过，解析结果不含 alpha.4/Cordis-alpha.3。
- 直接 SessionData 构造均绑定服务，自定义组合保留工作目录上下文，真实冷读/live Session 测试通过。
- 每项结合有包级行为验收；面向用户的结合另有浏览器验收，证明保留边界。
- 接缝台账记录已闭合、部分闭合与开放条件；不因名字相似删除整包。
- mobile、SDK、SSH、IM、Office、Computer Use 与产品路径退役在各自验收通过前不宣称已交付。

## Risks

SessionData 服务过期和 State Map 迁移可能让生命周期错误藏在类型修复后。官方新 UI 会与社区表面重复，实验包又不在默认组合中。认证和远程执行涉及凭据与授权风险。升级因此采用精确钉版、清缓存、真实组合和分阶段部分退役，本次盘点不直接切生产。
