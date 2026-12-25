# Agent Note: 把实时上下文占用放进会话面板

Status: implemented

[English](2026-12-25-context-lens-session-context-section.md) | 中文

## Problem

用户需要在对话旁边看到当前会话的上下文占用。Context Lens 已经能检查每次模型请求，但打开它是另一套诊断流程，会话顶部的按钮也不显眼。再在 Lens 里做一个当前上下文视图，会重复已有的构成和消息阅读界面，还会引入另一种快照含义。

## Decision

Context Lens 在环境信息之后贡献一个 `conversation.session.panel.section` 卡片。它读取官方 `contextPressure` projection，展示下一次请求占用和模型窗口；读取 `contextBreakdown`，展示系统提示、工具定义和会话消息三类实时构成。占用条的长度锚定服务商数据，三类估算值只决定颜色比例和各行前面的约数。用量与窗口都已知时才显示卡片。

「查看详情」调用现有 `openLatest(sessionId)`，打开当前 Context Lens 最新一轮的主对话请求。Lens 保留请求 / 耗时视图、`CapturedRequest` 语义和 Remote 协议。会话面板浮层在导航后关闭。原会话顶部 Lens 按钮退役，每轮回答下方的逐轮入口保留。

只有会话命令目录包含 `/compact` 时才显示「压缩上下文」。执行走这条正式命令，并处理它的结构化错误结果。projection、面板扩展位或命令能力缺席时，只移除对应卡片或动作。

`ui-conversation` 依赖随退役的顶部入口移除，换成可选的 `ui-session-panel` 能力。0.3.0-rc.2 之前的宿主不显示卡片，其他入口不受影响。

## Alternatives considered

**在请求和耗时之外增加第三个当前上下文主视图。** 否决：当前上下文与请求构成共用大部分界面，会形成两个重叠入口。

**在现有请求视图里加入当前快照，共用消息明细。** 原型评审后否决：它把下一次请求占用与历史 usage、缓存和响应诊断混在一起，轮次与请求导航也更难解释。

**保留会话顶部 Lens 按钮。** 否决：会话面板的「查看详情」已经覆盖同一个会话级目的地，还提供了更有用的周边信息。逐轮按钮定位不同请求，因此保留。

**另维护一个包含六类或更多角色分类的实时 projection。** 否决：替换与压缩需要逐节点记录分类账本。官方三类 projection 已能提供增量实时概览，细粒度消息分类继续留在现有请求详情里。

## Consequences

新表面保持小边界：会话面板展示实时占用和三类构成，Context Lens 继续展示现有请求诊断。三类估算值不宣称等于服务商精确总量。旧宿主只缺少可选卡片。请求采集保持只读，只有用户主动点击后才通过正式命令压缩会话。

## Testing

干净包构建和 409 项测试通过，另有 2 项依赖环境的测试跳过。插件独立性、面板规则、仓库 hygiene 和 Agent Note 格式检查通过。真实 0.3.0-rc.5 宿主验证了实时卡片、顶部入口移除、现有最新请求与逐轮导航、压缩成功后的实时数值，以及 390px 浮层进入 Lens 的路径。见[验收记录](../../../../docs/acceptance/2026-12-25-context-lens-session-context.md)。

全量 gate 进入全仓测试阶段后，停在 `canvas-novel/tests/preset-scope.spec.ts` 未导入就使用 `fileURLToPath` 的既有缺陷。main 上存在同一缺陷，本次没有修改那个包或其测试。
