# Agent Note: 会话面板的外部活动与源码行导航

Status: implemented

[English](2026-12-12-session-panel-external-activities.md) | 中文

## Problem

0.3.0-alpha.1 的会话面板已经提供原生后台任务和子代理活动，但外部子代理条目刻意保持静态：它不知道 local-agent 的运行注册表，也不知道怎样停止外部运行。Room 还有原生 Agent 无法表达的排队和待回答状态。File Preview 又优先认领文件地址，使新的 `sourceLines` 导航到不了真正实现它的官方渲染器。

## Decision

- **复用官方原生活动。** TaskPilot 现有后台任务和子代理胶囊保留作对照，但不再注册第二份原生任务或原生子代理活动。Local Agent 负责 `local-agent-runs` 补充，Room 负责 `room-runs`；这些 id 不与 `background-jobs` 或 `subagents` 冲突。
- **只投影外部成员运行。** Local Agent 读取 external 目录叶节点和 caller-delivered 的子会话后代，并通过已有的 `MemberContextStore` 确认其家族归属。原生摘要和 token 用量仍由原来的所有方负责。成员记录缺失时不虚构活跃运行，上下文占用不冒充计费用量，时间未知时不拿创建时间猜测。跳转使用 `uiWorkspace.openSession`，停止返回 `stopMember` 的真实结果。
- **投影 Room 的执行记录。** 现有 `executionRows` 提供成员、任务、provider、用量和时间。排队工作映射为 waiting，待验收和通过明确 run id 关联的待回答问题映射为 attention，已完成映射为 done，失败及不确定映射为 failed。没有这种关联的问题不会把所有行标为待回答。问题跳转留在 Room；成员运行打开其子会话。只有运行中的工作提供 `remote.cancel`，其传输结果会返回给面板。Room 的模式可见性规则保持不变。
- **只委托受支持的行导航。** 对于同一会话、已知工作区内的文件，只有明确给出正数行号且官方选中的渲染器声明 `sourceLines` 并采用 `text-pages` 加载时，才通过 `sidebarRight.openResource` 打开官方 `text` 类型，再通过所属标签页的动作关闭临时 File Preview 页。Markdown、不支持或不存在的渲染器、未知或工作区外路径以及交接失败，都保留完整的自绘详情与 diff 历史。
- **保持可选生命周期。** 活动通过延迟 `ctx.inject` 和作用域 effect 注册；旧宿主没有面板服务时原有行为不变。Local Agent 共用现有成员上下文订阅，Room 共用 `RoomStore`；两者都不新增定时器或跨包运行时依赖。每份观察结束时都会释放监听和成员监视。

## Alternatives considered

- **把 TaskPilot 的每一行再注册一遍。** 不采用：官方后台任务和原生子代理活动已经覆盖这些行及其原生停止通道，再加一份只会重复原生工作，没有新增能力。
- **把外部运行的所有方移进 TaskPilot。** 不采用：Local Agent 才拥有运行和取消事实。TaskPilot 再复制一份会让同一外部条目出现在两个新区块中，并诱导跨包依赖。
- **整体替换自绘文件详情。** 不采用：持久化 bash 写入收集、冷历史、工作区外读取、编辑和逐次 diff 并不是官方行导航提供的能力。
- **根据 DOM 偏移推断引用选区的源码行号。** 不采用：当前引用载荷没有可信行号元数据。引用选区和回链留在第三波，不把猜出的行号当成源码事实。
- **现在退役现有界面。** 不采用：迁移验收需要旧控件和详细视图作对照。因此，官方静态 external 条目和新的实时补充在验收期暂时共存，并不承诺长期保留两套 UI。五波后再评估最终收敛或向上游提出过滤接口。

## Consequences

旧宿主保留原有成员、Room 和文件预览界面，不出现新的可选区块。alpha.1 上不重复原生任务；验收期间，官方静态 external 目录条目可能与新的实时补充并存。包、持久化格式、停止授权及最低宿主版本要求都不改变。

本次只覆盖第一波，不迁移 Mobile、SDK preset、Quote 选区、能力目录策略、远程执行、IM、Office 或 Inspector，也不授权部署或发布。

## Testing

- Local Agent 活动测试覆盖仅 external 的投影、嵌套目录、用量、跳转、停止结果、快照复用、成员缺失和订阅释放；真实 Cordis 客户端注册还验证卸载。
- Room 测试覆盖排队、待回答、终态、失败、取消、缺少问题关联以及稳定快照。真实 Cordis 组合通过注册出来的条目驱动 `uiWorkspace.openSession` 和 `remote.cancel`。
- File Preview 测试覆盖渲染器排序、可选注册表释放、支持的行导航交接、Markdown、工作区外路径以及交接失败。包测试通过：Local Agent 651 项、Room 799 项、File Preview 250 项；另有一个既有条件跳过的 File Preview 测试。
- 独立启动的 alpha.1 实例提供用户验收证据。它独立于生产 3080，也不代表发布会到 npm。
