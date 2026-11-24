# Agent Note: 降低宿主历史布局停顿

Status: proposed

## Problem

一份 iPad Safari 长会话记录显示，历史消息任务耗时 930ms，随后一个计时器任务耗时 152ms。JavaScript 采样把约 525ms 归于宿主引用预览测量，把约 147ms 归于对话底部跟随测量。主线程停顿使页面真实不可交互，Mobile 连接提示无法修复这部分宿主渲染成本。

## Proposal

提交[上游性能报告](../../../../docs/upstream-proposals/2026-11-25-history-layout-performance.md)，覆盖 `QuotePreview` 与 `ui-chat` 滚动恢复。把非关键引用截断测量移出同步布局 effect，在 DOM 写入后调度，并避免无变化状态更新。审查批量历史滚动，避免中间 mutation 反复强制读取几何并执行最终对齐。

保留截断引用弹层、阅读位置意图、减少动态效果与重连语义。使用同类长历史在真实 WebKit 上重新采集时间线，而不只依赖桌面 Chromium 或单元测试。

## Alternatives considered

**由 Mobile 插件修补宿主行为。** 全局 monkey patch 会形成脆弱的私有 API 依赖，并越过宿主所有权边界，因此应在上游修改。

**增加原生加载超时。** 这只是允许页面更慢，不能解除主线程阻塞。

**只做整段对话虚拟化。** 窗口化可能有后续价值，但行为变化更大，不是先评估这两个已测得同步布局热点的前提。

## Acceptance criteria

上游改动保留引用与滚动行为，同时在真实 iPad Safari 上降低已记录的长任务。不使用插件 monkey patch 或增加超时。报告把尚未定位的 `scrollIntoView` 采样保留为后续证据，不把它分给未经验证的调用方。

## Risks

延迟截断测量若不能及时完成，可能短暂显示过期的溢出状态。滚动改动若不保留跟随意图，可能移动主动向上阅读的用户。两者都需要行为回归与真机覆盖。
