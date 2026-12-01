# Agent Note: 退役 Message Timeline，改用官方导航

Status: implemented

[English](2026-12-01-retire-message-timeline.md) | 中文

## Problem

官方原生轮次导航已覆盖长会话导航。保留社区文字轨道会继续承担另一套展示、DOM 几何、布局和配置维护。此前临时默认让位给官方，但用户随后明确选择统一使用官方展示并整体退役社区包。

## Decision

删除 `@khorsheed/dsh-message-timeline` 的源码、测试、包元数据和 Basic 专用截图。同步移除 Basic 的依赖、家族成员、canonical patch、成员导出、README 展示，以及 eval profile 的依赖、bundle 和源码安装清单。Basic 从 12 个成员降为 11 个。在 `scripts/retired-packages.ts` 注册该 npm 名称，防止组合中悄悄重新引入。

官方 turn outline、Turn Navigator 和 Trajectory 保留，不引入新的社区导航或上游扩展槽。Context Lens 不变。已有 npm 发布仅作为历史产物，不再作为维护中的兼容线；没有需要迁移的 Session 数据。

此前的[原生轨道取舍](../bug-fix/2026-12-01-native-turn-rail-preference.md)被本次产品决策取代。保留实现历史，不把删除写成最初意图。

## Alternatives considered

**保留社区轨道作为可选替代。** 被明确的产品决策否决：为了统一体验，剩余配置和生命周期成本不值得继续承担。

**隐藏轨道但保留包。** 否决：源码、安装元数据和未来兼容工作仍会保留，却没有用户收益。

**禁用官方导航。** 否决：官方导航现在是受支持路径，不引入宿主补丁或本地 fork。

## Consequences

生产必须部署 Basic，使其依赖和 canonical patch 不再携带退役成员。独立挂载过该包的 profile 需要单独移除；仅作为家族成员的组合不需要手改 YAML。Basic 的真实 Web 验收覆盖官方导航的加载、预览和跳转。特别需要旧文字展示的用户可停留在旧发布版本。

## Testing

Basic 构建与组合测试断言 11 个成员。真实导入会话验收确认官方导航出现、社区轨道不再出现，并能落到第一条消息及其预览。包独立性、profile 组合、生成的包目录和完整门禁检查悬空引用。
