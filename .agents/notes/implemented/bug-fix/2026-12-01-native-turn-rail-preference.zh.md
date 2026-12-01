# Agent Note: 原生轮次导航优先，不再叠加 Timeline

Status: implemented

[English](2026-12-01-native-turn-rail-preference.md) | 中文

## Problem

宿主 0.2.3-alpha.3 在与 Message Timeline 相同的左侧沟槽渲染自己的轮次导航。社区面板的窄栏降级不能解决重复：两条轨道可能占用同一位置，较宽的文字浮层也会与官方导航竞争。

## Decision

新增 `deferToNative`，默认 `true`。公开 `turnOutline` 投影存在时，Message Timeline 不再渲染平行轨道，由官方导航拥有这个区域。显式设置 `deferToNative: false` 可保留展开的逐消息文字列表。没有投影时，原有已加载窗口和分页回退仍然可用。`enabled: false` 仍关闭整个贡献。

这是社区侧的组合决策，不是覆盖上游。官方轨迹 View 可通过会话 View 菜单取消固定；本次不声称官方轮次导航另有独立开关。

## Alternatives considered

**只把社区面板进一步收窄。** 否决：同一沟槽仍会留下两个用途相同的控件。

**禁用官方导航或删除 Message Timeline。** 否决：不在本地修改宿主，而且展开的文字预览作为显式备选仍有价值。Context Lens 不受影响。

## Consequences

默认组合只有一条左侧导航。偏好逐句预览的用户可通过配置启用原社区展示。没有投影的组合保留回退代码及其测试。

## Testing

组件测试覆盖 `turnOutline` 存在时隐藏，以及关闭原生让位后保留原大纲行为。配置和 apply 测试钉住默认值及其注入到轨道的过程。真实 Web 组合验收还通过实际 Session 服务追加第二轮：官方导航出现，社区重复轨道不存在，并能落到第一条消息及其预览。
