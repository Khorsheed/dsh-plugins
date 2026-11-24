# Agent Note: 移除 Whalesong 空闲布局测量

Status: implemented

## Problem

Whalesong 侧栏浮层每秒测量一次 DOM 锚点，并在 DOM 变化后立即测量。在 iPad 的大会话中，一次此类计时器读取在历史渲染后造成了约 152ms 的同步布局工作。即使页面和锚点没有变化，测量也会运行，给已经繁忙的主线程增加可避免的停顿。

## Decision

浮层不再创建 interval。DOM mutation 记录把测量合并到下一个动画帧；没有动画帧能力时退化为零延迟调度。窗口 resize 保留显式同步重定位，公开的 `sync()` 测试／调用方路径也保留。

浮层自身的 mutation 不再调度测量。位置和可见性不变时跳过写入；销毁时除 observer 和 resize 监听外，还取消待执行的帧或 timeout。现有 wordmark／fish 锚点和缺锚点回退保持不变。

## Alternatives considered

**降低轮询频率。** 更慢的计时器仍会在空闲页面强制布局，而且在侧栏真正移动时依然滞后。事件驱动的帧调度移除空闲工作，同时不降低回退的可靠性。

**只观察元素尺寸。** 侧栏可以只移动而不缩放图标，因此 DOM mutation 与窗口 resize 仍需覆盖位置变化。

**在 Mobile 移除浮层。** 这是通过删除用户可见功能隐藏性能成本，而不是修复不必要的工作。

## Consequences

不再每秒读取布局，也不在 mutation 投递中立即测量。DOM 驱动的重定位最多等待一帧；直接 resize 与显式 sync 行为不变。此改动移除了时间线中插件自有的计时器热点，但不处理宿主的引用测量或对话滚动成本。

## Testing

Whalesong 96 项测试全部通过。浮层回归覆盖不创建 interval、DOM 变化合并到一帧、帧前不测量、不触发自身后续测量、锚点替换，以及既有 resize／回退／销毁行为。
