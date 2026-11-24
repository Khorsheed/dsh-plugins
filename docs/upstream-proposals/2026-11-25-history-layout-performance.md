# 长会话历史渲染的同步布局成本

状态：已用 iPad Safari 时间线定位，待上游评审；未修改或部署宿主。

宿主源码基线：`9c2670d3bce`，`@deepseek-ai/dsh-client-ui-primitives` / `@deepseek-ai/dsh-client-ui-chat` 0.2.2-rc.5。

## 现场证据

录制包含 138 个网络请求及完整脚本、布局、CPU 和 JS 采样。一次 WebSocket 历史消息的 `message` 任务耗时约 930ms，随后一个计时器任务耗时约 152ms；同段出现约 211ms 的样式计算和 111ms 的强制同步布局。长任务期间主线程无法响应点击，不需要用透明遮罩解释“页面不可点”。

JS 采样将主要热点指向：

| 热点 | 采样耗时 | 对应源码 |
|---|---:|---|
| 引用预览同步尺寸测量 | 约 525ms | `packages/client/ui-primitives/src/QuotePreview.tsx:59-70` |
| 对话底部跟随的 `scrollMetrics` | 约 147ms | `packages/client/ui-chat/src/client/chat/use-scroll-follow.ts:16-19` |
| 原生 `scrollIntoView` | 约 83ms | 当前导出未保留足够调用方信息，需继续保留采样定位 |

这些数值是一次真机记录的采样结果，不是跨设备固定基准；但它们与同一时间窗内的样式计算、强制布局及不可交互状态重合。

## 引用预览：避免在布局 effect 中逐个读-写-读

`QuotePreview` 在 `useLayoutEffect` 中读取 `source.scrollWidth` 和 `source.clientWidth`，随后调用 `setTruncated`。大量历史卡片一次提交时，测量可能强制布局；状态更新又可能使后续卡片重新计算样式。

建议先采用小范围改法：

1. 将非首屏必要的截断检测移到被动 effect，并用 `requestAnimationFrame` 在 DOM 写入后统一测量。
2. 只在截断结果实际变化时提交状态，避免无变化的更新。
3. 若一次提交仍有大量卡片，再评估共享的读／写分批调度，而不是在每个卡片内独立强制同步布局。
4. 保留截断后的完整引用查看能力、键盘与触屏行为；不要只用 CSS 隐藏文本后移除原弹层。

不建议由社区插件 monkey-patch `useLayoutEffect`、`scrollWidth` 或宿主组件。那会扩大版本耦合，不能成为运行时修复路径。

## 对话滚动：批量历史更新后一次最终对齐

`scrollMetrics` 连续读取 `clientHeight`、`scrollTop` 和 `scrollHeight`。`use-chat-viewport.ts` 的 `scrollToBottom` 与 restore/follow 路径在大量 DOM 写入期间调用它，采样中形成明显的强制布局热点。

建议审查批量历史恢复和底部跟随的读写顺序：

- 批量更新期间保留用户阅读位置或跟随意图，DOM 稳定后做一次最终测量和对齐，避免每个中间状态重复 restore。
- 同一次操作需要前后几何值时，明确区分测量阶段与写入阶段，避免在多个卡片之间交错读-写-读。
- 不跨帧缓存 `scrollHeight` 等会变化的值；优化的是重复测量时机，不是让滚动使用过期几何。
- 保留用户向上阅读时不自动吸底、减少动态效果设置以及断线恢复后的既有语义。

## 验收标准

- 使用同一份长历史会话，在真实 iPad Safari 上重新导出时间线，与本次 930ms 消息任务、525ms 引用测量和 147ms 滚动测量比较。
- 历史打开、切换会话和断线恢复期间，正文、 composer 与侧栏保持可交互；不仅检查最终是否加载成功。
- 覆盖含多条引用、长代码、公式和已完成轮次的会话；检查截断引用弹层、阅读位置与底部跟随。
- Chromium 移动视口可用于回归，但不能替代真实 WebKit 验收。
- 不把调大原生加载超时当作性能修复，也不以网络面板全部 200 作为正文已经完成的证明。

## 当前边界

本材料只提出宿主修复建议。社区已经分别处理 `turnFiles` 在途请求去重、轮次摘要断线读取和 Whalesong 每秒测量；这些改动不能替代宿主引用与滚动路径的优化。当前没有可声称已完成的宿主性能修复或真机改善数据。
