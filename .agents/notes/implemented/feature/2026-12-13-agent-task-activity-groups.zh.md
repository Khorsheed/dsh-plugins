# Agent Note：Agent 与任务活动分组

Status: implemented

[English](2026-12-13-agent-task-activity-groups.md) | 中文

## Problem

最初的外部活动实现把 Local Agent 和 Room 当成互斥的分栏名称。通过 Local Agent 执行的 Room 成员会同时出现在两栏，被算成两个 Agent；没有官方目录标签的调用方委派又退回工作区名称。provider 与调用来源是独立事实，不是互斥的 Agent 类型。用户选择 Agent／任务的信息模型，并要求通过宿主接口汇总。

## Decision

Local Agent 通过 `subagents` 活动组报告外部成员身份，Room 通过 `background-jobs` 活动组报告工作。来源 ID 仍是 `local-agent-runs` 和 `room-runs`，用于条目 Slot 与释放生命周期。支持分组接口的宿主把原生与外部成员归入 Agent，把原生后台作业、共享任务与 Room 工作归入任务。当前 alpha.1 会忽略新增元数据，这些来源回退为独立的 Agent 与任务分栏，既有成员与 Room 管理视图不变。

Local Agent 条目带有 `mergePriority: 10`，同一子会话的实时外部成员记录因此优先于宿主静态外部条目。Room 创建的成员仍保留在 Local Agent 的完整成员清单里：去重只针对展示实体，不改变成员归属。

`LocalAgentMemberContext` 现在可携带最近持久化的 `label` 与准入 `caller`。活动条目优先使用描述中的名称，并把 Room 作为次要来源。事实来自实时或冷成员上下文本来就读取的子会话事件，不新增轮询或持久记录类型。旧日志缺字段时仍回退到目录、会话标题、 harness 名称与 ID，不再把工作区当成成员名称。

上游候选为宿主活动注册表增加通用的 `group`、`mergePriority` 与 `sourceActivityId` 语义，保留原生分栏 ID、来源 Slot 和来源生命周期。接口见[上游提案](../../../docs/upstream-proposals/2026-12-13-session-activity-groups.md)；[第一份活动记录](2026-12-12-session-panel-external-activities.md)继续记录原始活动投影与源码行导航。

## Alternatives considered

- **从 Local Agent 排除所有 Room 成员。** 否决：这会让完整成员清单失真，把 provider 归属与调用来源混为一谈。
- **只改分栏名称。** 否决：改名不能消除 Agent 重复计数和静态／实时状态冲突。
- **在社区插件中集中聚合。** 否决：现有公开接口无法合并原生分栏，集中插件还会重复事实所有权并引入包依赖。
- **所有插件都依赖上游原型。** 否决：可选元数据保留旧宿主行为，只有原型实例展示原生归并，不引入生产宿主分叉。

## Consequences

验收场景中有两个外部 Agent：一个直接委派、一个由 Room 创建；任务栏另有一项 Room 任务及原生后台作业。Room 执行同时出现在 Agent 与任务中分别描述执行者与工作，不再被算成两个 Agent。宿主归组后，静态外部条目与实时成员状态不再相互冲突。

当前官方宿主保留兼容基线，不增加包依赖。上游工作树只是独立提案，不修改跟踪的宿主检出，不代表上游已接受、已发布，也不授权部署或发布。

## Testing

宿主聚焦活动分组与浏览器插件测试通过，覆盖去重、来源移除、直接观察、旧行为与无效冲突；`build:artifacts` 通过。插件测试覆盖分组元数据、持久化展示事实、活动投影及既有停止／跳转。可回放浏览器实例验证合并展示与源码行导航，不调用真实模型。
