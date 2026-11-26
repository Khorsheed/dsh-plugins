# Agent Note: Member Provider Contract v1

Status: proposed

## Problem

local-agent 核心已经持有 activation 与持久执行账本，但 provider 特有的生命周期代码与 Room 的协作代码仍有重叠。能力发现散落在可选方法探测和 UI 分支里。Room 首次派发的简报嵌在执行路径中，导致投递方式与内容难以独立验证。`eval`、Context Lens、Desk 插件、collaboration、mobile、TaskPilot 与 ankh-guard 都消费相关公开面，因此只改 Room 和 provider 会让整个生态的执行事实失去兼容性。

这次迁移必须降低维护成本，而不是再增加一层抽象。不能留下两套执行系统、两份事实源、没有真实消费者的能力或永久迁移开关。

## Proposal

以 Member Provider Contract v1 分阶段交付，每个阶段删除它替代的旧实现。

### 公共兼容边界

- `localAgent.run`、取消、插话与读取 API 是唯一执行入口。`eval` 直接迁移到 `run`；完成仓内与公开发布消费者审计后删除 `start`/`resume`，不保留永久包装。
- 保持 `local-agent/execution`、`executionId`、`cause/task`、`turns`、`unrecorded`、镜像步边界、用量位置与 Room 的日志/Remote 关联稳定。新 Projection 只是派生读模型，绝不成为第二份执行事实写入源。
- 保持 `roomModes`、`dsh.agent.desk`、Desk 事件、member/run id、参与者授权、Remote 请求响应形状与宿主进程事实稳定，除非消费者共同评审后做增量修改。
- 持久日志与账本读取兼容集中管理。它们不是迁移脚手架，不能按死代码删除。

### Capabilities

由核心提供统一能力查询：静态 provider 声明与 execution 级动态答案。先迁移只读 UI 和 Room 分支，再迁移执行调用。删除方法存在性猜测和 provider 特有 UI 降级。每个声明支持的能力都必须有行为测试证明。

### 简报

把 Room 简报构造提取为纯 prompt package。首次迁移逐字保持模型输入，包括首次派发内容、后续增量、通知、held reports 与私有指令隔离。只有真实消费持久指令通道的 provider 才实现该通道；否则保留统一后的 first-dispatch，不交付没有消费者的 capability 字段。

### 执行与 eval

补全统一执行请求，使其覆盖 fresh/resume 意图、`scope`、`exec`、`configurationLock`、model、effort、cwd、cause/task、幂等 key、回调与取消。将 `cell-once`、`readiness`、`judge` 直接迁到 `run`，验证冻结配置、子会话身份和证据/readback 关联。所有消费者迁完后删除 `start`/`resume`；若存在公开发布消费者，只允许有边界的废弃期，不保留永久适配器。

### Providers

在 `LocalAgentRegistry.run` 内引入统一内部 driver。Legacy driver adapter 只存在于开发期。迁移顺序为一次性 exec 公共路径、Kimi live、dsh live、Codex/Claude live。每家必须先通过契约测试和真实执行，再删除旧生命周期、恢复、取消、进度映射和失效测试。核心负责身份、幂等准入、FIFO、activation 释放、执行记录与重启对账；provider 只负责协议传输与事件转换。

### 跨插件验证与清理

为新生产者/当前消费者运行契约测试，覆盖 Context Lens、eval、collaboration、Desk 插件与 agent-nav、TaskPilot、mobile、ankh-guard。对 canvas 和另一个资源绑定插件做端到端验证，包括 stand-in 创建/销毁。验证混合 provider 房间并发、协调者交接、queue/steer/cancel、提问、审批、compaction、自开轮、后台任务，以及 queued/running/等待交互/held report 状态下的重启。

发布前删除 legacy driver adapter、迁移开关、失效导出、死简报路径、provider 生命周期残余和只被已删除测试引用的生产代码。只保留真实消费者与集中的持久数据兼容。最后运行相关包 build/test、`pnpm gate`、tarball 全新/升级检查、真实 provider 验收与隔离实例验证矩阵。

## Alternatives considered

- **用官方 spawn 替换 Room。** spawn 适合独立 preset specialist，但不提供 Room 的共享协作、持久计划、provider 桥与插件 Desk，不能直接降低这套协作语义的维护成本。
- **永久保留 `start`/`resume` 包装。** 这能避免立即修改消费者，却保留第二个公开执行词汇。既然 `eval` 可以迁移，包装只允许作为已发布消费者的有边界废弃方案，不是目标状态。
- **一次性完成全部迁移。** 协议、生命周期、提示词与数据契约回归混在一起，失败无法有效审查，因此必须分阶段并设置删除门禁。
- **只增加抽象而不删除旧路径。** 这会增加代码与运维歧义，明确属于失败结果，而不是部分成功。

## Acceptance criteria

- `run` 是唯一执行入口，`start`/`resume` 与 legacy driver adapter 均不存在。
- 每家 provider 只有一个协议适配器，不再私有维护队列、恢复、取消或终态状态机。
- Capabilities 只有一个核心权威来源，所有声明值都有行为测试。
- 简报只有一个组装源，兼容迁移期间保持逐字一致，不存在没有消费者的持久通道。
- 新执行日志可被当前 Context Lens 正确读取，旧日志与账本可被新实现正确读取。
- `eval` 以完整配置保真使用 `run`；Desk、collaboration、TaskPilot、mobile 与 ankh-guard 保持公开行为，或获得明确的增量适配。
- 不存在迁移开关、双写、无消费者的预留能力或只服务旧实现的测试型生产路径。
- 所有受影响包测试、`pnpm gate`、真实 provider 调用、混合 provider 房间流程与真实重启矩阵均在隔离实例中通过。

## 实现决策

- 首次 `run()` 必须声明 `member.create`（空对象即可）；省略表示续接，未知续接会被拒绝，而不是意外创建一次付费执行。`reattach: false` 保留。注册时恢复默认与全部已有命名 scope，冷启动按 child ID 续接不再依赖预先调用 `homeDir`。provider 在现有 delegation 记录中保存首轮容器目标；续轮通常只需 child id，若调用方给出 `requiredExec` 则必须精确匹配，否则启动前失败，旧宿主续接不受影响。
- `LiveDriverGenerations` 与 `LiveRoundScheduler` 替代四份私有代际开关与 round chain，没有第二个公开执行入口或事实源。协议自身的自开轮、恢复、取消与镜像串行仍由各适配器负责。
- 已到期的单版本对账兼容连同 Remote 参数、wire schema 分支与测试替身一起删除：core `reconcileExecution`、收件箱 `reconcile`、Room `reconcileDelivery` 与正式目标 `reconcile` action。历史对账记录和旧持久状态仍按原语义读取。
- 不新增持久指令通道。`SubagentStartRequest` 与现有 provider 没有消费者。首轮简报、后续增量与恢复后的 CLI transcript 已能保留身份，无需重复发送完整简报。
- 成员模型配置沿用现有 provider/member 目录接口。未启动成员回退到 provider 目录，不伪造 child 或发起付费执行；表单项同时匹配 `value` 与 `resolvedModel`。模型和推理强度字段复用现有锚定配置菜单，不再使用原生 select。未声明的推理选项保持禁用并明确标为未知，不虚构能力。
- 子 DSH 续接时显式记录本次启动解析出的模型选择，与官方 headless 行为一致：provider 切换不得被旧会话最后使用的路由覆盖；只有 provider 和模型都不变时，才在未指定强度的情况下保留原强度。一次性与 live 的新建、续接都遵循这一规则。
- 父会话的 `subagent/catalog` 发现记录按子会话 ID 幂等。首次启动失败可能已留下子会话描述与发现记录；重试拿到重建的 child header 时不得再写重复记录，否则宿主会拒绝读取这份持久日志。
- 子 DSH 的 exec 和 live 轮次与其他 provider 一样通过 `local-agent/context` 记录当前上下文占用。官方压力投影读取完整原生日志，采用最近一次请求的输入与缓存流量，不使用多轮累计用量。旧日志若无法被投影读取，只省略这一可选观测，不影响对话镜像或轮次结果。该投影在构建时编进 provider，发布入口不再解析 token-meter，也不会加载 TypeScript 源码；原生 Node 的发布入口用例覆盖这一产物。
- 成员工具要求 Kimi Code CLI 2.8.1 或更新版本。旧版本可能在 MCP 发现完成前固定首轮工具基线；2.8.1 改为首次请求时才初始化 loop。父会话是 Room 时，provider 在创建付费会话前拒绝旧 CLI 并明确提示升级，不增加第二套启动协议，也不再让首轮工具悄悄丢失；非 Room 委派不受这项限制。
- Kimi 成员桥固定使用 `dsh-member` server key。共享 `mcp.json` 只保存静态坐标；exec 轮次的 token 随该 CLI 进程环境传递并由其 MCP 子进程继承，因此并发写入幂等，轮次结束不再删除条目。历史带后缀条目只在后缀为十六进制时清理，保留相似命名的用户服务。
- 成员桥 listener 由绑定结果决定所有权，只有 inode 未变化的失效 socket 才能清理；销毁会等待尚在进行的启动收尾。同时启动、非所有者退出与启动中卸载，最终要么保留可连接的存活 listener，要么不留 socket，不再出现双所有者或路径误删。

## Risks

- 共享核心缺陷会同时影响所有 provider，因此必须保留各协议顺序规则并运行共享契约测试。
- 如果幂等或 activation 所有权改变，重启/重试可能重复付费工作或外部副作用，真实重启验证是发布阻断项。
- 提示词投递变化会改变有效上下文与 transcript/Lens 投影，文本与传输方式不能在同一步改变。
- 删除公开 API 可能破坏未见消费者，必要时必须先做发布面审计与有边界的废弃。
- 如果迁移停在新旧路径共存状态，维护成本会比当前系统更高，因此该状态不得部署生产。
