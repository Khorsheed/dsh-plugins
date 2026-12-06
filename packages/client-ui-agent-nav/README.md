# @khorsheed/dsh-client-ui-agent-nav

[English](README.en.md) | 中文

让各个模式插件在「模型刚写了东西」时，用同一种方式把你带到那个位置。你不需要单独安装它：画布、长篇小说等插件已经把它内置进去了。

## 它是什么

一个只在构建期使用的共享源码库（不发布，`private: true`）。它不注册任何东西，各插件以 `workspace:*` 依赖它、直接引用源码，打包时内联进各自的 `lib/client.js`。

它提供：

- **去向行**：写入类工具在回答末尾加一行 `⟦dsh-nav⟧{…}`，说明刚写的东西在哪个面板、哪个位置（比如「画布 · 章节 · 第 3 章 · 看计划」）。`readDestinations` 读出它，`stripDestinations` 在卡片上把它藏起来。
- **唯一的跟随规则** `decideFollow`：只有明确打开 / 交付物（`follow: 'always'`）或待你处理（`card.awaiting`）的结果才可能自动打开，普通进度只留卡片；同时还要满足你在看这个会话、亲眼看着调用完成、没有任务期保护、窗口不窄、这个回合还没跳过。
- **跟随器** `startNavFollower`：监听屏幕上那个会话的实时事件，按上面的规则打开或标记；每次判断打一行 `[nav] dest=… decision=… reason=…` 日志。
- **`interactionHandlers` 和 `holdInteraction()`**：既识别一次面板操作，也能在试玩、答题、编辑、播放、核对期间持续保护你的工作位置。

```ts
import { followerHostOf, startNavFollower, interactionHandlers } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
```

## Compatibility

需要 DSH 0.2.3-alpha.4 或更新版本，已在 0.2.3-alpha.4 上验证。宿主缺少右栏 `mounted` 或会话事件窗口时，跟随器不启动，插件只保留会话里的卡片。

## 给开发者

契约正本见 [docs/agent-nav.md](https://github.com/Khorsheed/dsh-plugins/blob/main/docs/agent-nav.md)。
