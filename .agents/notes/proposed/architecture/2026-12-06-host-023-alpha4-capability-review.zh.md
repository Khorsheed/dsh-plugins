# Agent Note: 宿主 0.2.3-alpha.4 能力盘点

Status: proposed

[English](2026-12-06-host-023-alpha4-capability-review.md) | 中文

## Problem

`dsh-v0.2.3-alpha.4` 标签改变了 Session 运行时拆分、Session 构造、工具执行环境和多个 Remote 命名空间，也提供了与社区插件重叠的成熟能力。只升依赖会留下已删除导出的调用；只看名字做产品评审，又会误删官方尚未覆盖的持久化、续接、授权或领域工作流。

## Proposal

以 `dsh-v0.2.3-alpha.3` 为基线审查精确的 `dsh-v0.2.3-alpha.4` 标签（`da0d9842537f`），把工作分成四类：结合官方能力、启动此前受阻的工作、切换到官方接口、退役代码。产品删减不并入兼容基线。

### 结合官方能力

| 官方能力 | 社区消费方 | 结合方式与保留边界 |
|---|---|---|
| `workspace-changes` | `file-preview` | 读取实时 Git 工作树摘要与 diff，补足 shell 改动。保留持久插件记录、冷历史读取、非 Git 路径和文件浏览：官方摘要随 live Session 消失，快照覆盖外的 shell 改动仍不可见。 |
| `sessionActivities` 与会话面板 | `taskpilot`、`local-agent`、`room` | 把外部 CLI 与房间工作发布为活动来源并配图标。它不能替代 `api-session/status`：该服务喂给会话岛，不提供会话列表的合并 running 状态或初始快照。 |
| `sessionQuery` 与 `SessionData` | `context-lens`、`local-agent`、`room`、`eval` | 用校验过的 live/cold 观察、关系追踪与增量状态求值读取当前实例日志。保留实时 `llm/stream` 采集和各 provider 的 scoped-home 读取器；`sessionQuery` 不读另一个 DSH home，因此 S26 保留。 |
| SDK 持久恢复、query、审批与用户提问 | `local-agent-dsh` | 一次性/续接及人机交互复用官方传输。保留家族镜像、模型/preset 组合、流式与取消驱动：SDK wire 仍无 prompt-cancel（S8）。 |
| `session-auto-resume` | `ankh-guard`、`room` | 评估让普通根 Session 走官方恢复。保留守卫凭证/canary 报告和房间/成员对账，不把等待输入或外部 CLI 工作交给普通会话续跑。 |
| `goal` 与 `goal-round-driver` | `room`、`eval` | 仅在领域确实是一个会话一个目标时使用持久目标。不能用每 Session 仅一个当前目标的服务替代 Room 多任务证据计划或 eval 按单元编排。 |

### 启动此前受阻的工作

1. **IM 薄通道。** 在官方 `im`、`im-connector` 与飞书/QQ/Telegram 适配器上实现既有 `dsh-im` 提案的增量。官方负责机器人生命周期、消息存储、历史、回执和平台渲染；社区增量负责 Room 通知策略、身份/资源授权与可选 Room 投递。不再造传输、聊天 UI 或未过滤过程流。官方 owner/everyone 准入不是提案的双 ACL，因此授权仍单独验收。
2. **低权限 SSH 实验与证据采集。** 用 `ctx.environments` 启动推迟的 lab/eval 执行探针。按副作用为工具显式声明 `environment`（`bound`、`explicit` 或 `independent`）；省略仍保持仅本机。沙箱可用性、远端进程监督与持久证据分别验收，不当作自动继承的保证。
3. **Office/文档摄入。** 用 `officeKit` 与 `tool-document` 为 reader/library/canvas 提供文档预览、页面检查和可选转换。保留 reader 的归一化 HTML 阅读模型与现有 Web 预览回退。转换不等于结构化提取，远程工作区不支持转换，OCR 另行决定。
4. **SDK 一次性迁移。** 按既有 M1 提案把 dsh 一次性/续接迁到官方 SDK，再把 `local-agent-dsh-headless` 缩为 serve-only。S8 未关闭前不删除 serve。

### 切换到官方接口

- **兼容基线：** 所有解析到的官方包、Cordis、Loader/Include/Group、Cosmokit、Schemastery 钉到 alpha.4，两个固定 CI 工作流同步。`appendPluginRecord`、`pluginRecordOf`、`foldSurface`、`SessionPreparation` 与具体 `Session`/`SessionStore` 值移到 `dsh-session-store`；事件类型与 surface 谓词留在 `dsh-session`。测试数据经 `checkSessionLog`、`ArraySessionData` 构造，通过当前 Store/SessionData 生命周期发布，真实 Store 旁挂 `PersistedSessionDataService`。
- **Remote 命名空间：** `datasets`、`collaboration` 与多宿主探针的模型目录/默认模型调用改到 `models`；原生文件动作及授权规则改到 `desktopFiles`。测试和授权字符串同批改。
- **消息工具：** 普通用户消息动作迁到 `conversation.chat.user-actions`，评估用 `conversation.chat.user.content` 取代完整克隆渲染器。保留行内编辑/模型选择、撤回隐藏、恢复行与 S12 的角色诚实回退；新槽位本身不实现编辑或撤回。
- **引用：** 聊天选区改走 `uiConversation.interactions` 与官方消息引用呈现。保留非聊天表面、第三方动作注册表、侧边对话投递和无官方对应物的预览能力； parity 测试后只删除重复的聊天 DOM/codec 路径。
- **文件与工作树：** 合适处使用 `desktopFiles`、目录交接与官方文件树 Factory。保留 Session 工作区之外的任意根目录与定制预览/导航表面。
- **活动与文件变更：** `sessionActivities` 与 `workspace-changes` 作为新增的官方读取模型接入，不据此删除外部运行或持久历史实现。

### 退役代码，不按名字退役整包

没有任何社区整包在 alpha.4 有行为和数据所有权等价的官方替代。以下只允许在指定 parity 证据成立后退部分路径：

- `local-agent-dsh-headless`：SDK parity 后删一次性/续接；保留 serve 与中断 wire。
- `client-message-tools`：官方动作/内容面保住编辑、模型选择与撤回行为后，才删普通用户消息克隆渲染器。
- `quote`：官方 parity 后删重复聊天选区与引用呈现；保留通用动作面。
- `ankh-guard`：官方自动续跑 parity 后删普通中断会话 follow-up；保留 watchdog 与全部报告。
- `taskpilot`：会话面板 parity 后删重复原生 job/subagent 呈现；保留外部 CLI、详细轨迹与停止/中断控件。
- `file-preview`：仅在官方实时数据覆盖且不需持久历史的场景删自定义 diff 路径。

不退役 local-agent providers（官方 Claude/Codex 是一次性且无续接/过程流）、`client-session-title-edit`（官方是侧栏行重命名弹窗，不是会话头原位控件）、`local-files`（官方文件树只有一个工作区根）、`context-lens`（官方 Trajectory 没有请求组成/缓存分析与外部 CLI 通道）、`client-ui-voice-input`（官方是完整 composer UI，不是消费方共享状态机）、`capture`、`mobile`、`worktrees` 或 `capability-catalog`。

### 保留未闭合接缝

S8、S10、S12、S13、S14、S15、S17、S19、S20、S21、S22、S23、S25、S26 保持开放。S2 只改善实时 Git 工作树数据，不是持久或通用的 bash 写入报告。S12 的 `user/message` 投影仍不加入 surface。此前的活动贡献提案只被会话岛部分满足：列表 running 状态租约仍缺。聊天选区交互落地了选区提案的一部分，文档预览与来源锚点仍未实现。

### 交付顺序

1. 建立并验证 alpha.4 依赖、构建、测试基线。
2. 用聚焦真实组合测试完成 Session 与 Remote 命名空间的机械迁移。
3. 分独立包提交接入活动、工作区变更与官方选区/动作槽。
4. 先做 SDK、自动续跑与冷查询 parity 探针，再删旧路径。
5. IM、SSH、Office 作为单独验收的产品增量启动。

## Alternatives considered

**只升 lockfile 就宣布兼容。** 否决：Session 导出与构造器删除同时影响生产和测试，必须通过干净构建找全集，不能从 alpha.3 外推。

**凡有官方同名能力就退役整包。** 否决：官方文档明确保留一次性外部 agent、仅实时的变更数据、单根文件树与无 SDK 取消，这些边界正是我们的差异能力。

**默认把所有工具迁到远程环境。** 否决：省略环境声明刻意保持仅本机。目标环境必须逐工具论证，并验收沙箱和证据。

**等稳定宿主再做适配。** 否决：精确钉版 alpha.4 检出能提供可复现迁移证据，且不要求生产部署或发布。

## Acceptance criteria

- 精确 alpha.4 宿主完成安装和构建；社区工作区干净构建与全量测试通过，解析结果不含 alpha.3/Cordis-alpha.2。
- 所有生产导入与测试组合使用新 Session 包；JSONL 冷读与真实 live Session 发布仍通过。
- 每项结合都有真实组合或浏览器验收证明保留边界；不因名字相似删除整包。
- 接缝台账记录哪些条件已闭合、部分闭合与仍开放。
- IM、SSH、Office、SDK serve 删除与自动续跑删除在各自验收通过前不宣称已交付。

## Risks

Session 拆分触及大量测试，可能让语义变化藏在绿色类型检查后。Remote 命名空间迁移同时改变授权字符串。官方新 UI 与社区表面若同时启用会重复。必须用显式组合和浏览器测试、分阶段部分退役来约束，且本次盘点不直接切生产。
