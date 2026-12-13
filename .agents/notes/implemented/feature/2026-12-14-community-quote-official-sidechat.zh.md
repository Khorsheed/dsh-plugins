# Agent Note：社区 Quote 界面组合官方 SideChat

Status: implemented

[English](2026-12-14-community-quote-official-sidechat.md) | 中文

## Problem

[首次官方 SideChat 集成](../simplification/2026-12-13-quote-official-sidechat.zh.md)正确删除了失效 Remote，却误解了用户想保留社区 Quote 体验的偏好。主会话消息选区显示官方横向胶囊，社区竖向菜单只出现在聊天外。功能检查只证明动作可用，没有断言视觉归属，用户在验收实例中立即发现了这个偏差。

官方插件提供 SideChat 分叉 Remote、会话历史和右侧栏资源，但其选区控制器是私有的，只调用 Remote 不会插入引用。重新引入退役的社区 SideChat，或只给官方胶囊换颜色，都会重新带来维护和契约问题，而不是解决问题。

## Decision

同一套社区竖向浮层负责会话消息和任意非编辑选区。官方 keyed `conversation.chat.text-interaction` Quote 通过公开 `priority: -1` 在两种加载顺序下都被遮蔽，卸载时恢复。删除短暂存在的官方胶囊 Copy 组件、对应 CSS 和官方来源排除路径。会话与其他选区统一保留我们的出处、公式投影、引用 chip、复制和第三方动作。

`src/client/sidechat.ts` 是组合公开官方能力的薄客户端层。它要求官方 Remote、会话服务、右侧栏和已注册的 Sidechat tab 类型同时存在，排除 subagent/side 来源，调用 `sidechat.fork`，等待子会话入列，以 `connection: false` 和 `conversation` facet 临时 retain，通过官方输入机插入同一个社区 chip 或纯文本回退，再打开官方资源。侧栏接管后释放临时引用，插件卸载会中止等待。

仍然不存在 Quote Host Remote、`ctx.sideChat.openWith`、pending-ref 存储或社区会话实现。[失效桥接的删除](../simplification/2026-12-13-quote-official-sidechat.zh.md)继续有效。官方 SideChat 声明为可选官方 peer，需单独安装；任何所需能力缺席时社区侧聊行隐藏。文件和文章可以带自己的出处走这条路径，但不恢复退役的通用 prompt、工具和画布契约。

官方 `/side` 命令和官方引用回主会话动作保持原行为。本包负责选区菜单以及它插入子会话的初始引用，不负责官方插件产生的每一种引用。

## Alternatives considered

- **保留官方胶囊，只追加复制。** 用户否决：即使动作可用，也没有提供社区视觉与引用体验。
- **把官方胶囊改成竖向卡片。** 否决：CSS 无法恢复社区出处、引用 chip、公式处理和第三方动作，还会把行为绑定到官方呈现细节。
- **导入官方 SideChat 选区控制器。** 否决：它是包内私有实现，不是受支持的公共服务。当前组合只使用公开 Remote、会话、输入机和侧栏契约。
- **恢复旧社区 SideChat 提供者或 `quote.addRef`。** 否决：官方已经持有持久会话和侧栏历史，不需要第二套存储或 Host 桥接。

## Consequences

用户在会话内和其他位置看到同一套社区竖向 Quote 菜单。安装官方 SideChat 只会增加可用的侧边对话入口，不改变这个呈现；卸载社区 Quote 则恢复官方引用交互。不会再仅凭 Remote 命名空间存在就显示侧聊动作，因此之前的“可见但不可用”不会通过这条探测复发。

本包仍可独立安装，没有 Host Remote。已有官方 SideChat 会话直接复用，不需要迁移或删除数据。本次不升级基线、不部署生产、不发布 npm、不 push。

## Testing

全部 112 项 Quote 测试通过，覆盖两种加载顺序下的 keyed 表面优先级、完整能力探测、官方 fork/list/retain/open 时序、子会话请求中的社区出处、拒绝路径、引用释放和中止处理。Node 24 对宿主 0.3.0-alpha.1 的干净构建通过。

真实浏览器组合中，消息选区使用社区竖向菜单，官方横向胶囊数量为零。引用到当前会话生成社区标签；引用到侧边对话在官方侧栏生成同一个 chip，点击可查看完整原文。输入追问保留 chip，固定侧聊回复可引用回主会话；任意选区使用同一个社区菜单，复制逐字一致。当前页面没有控制台错误或警告。fixture 直接写入回复，不调用真实模型。
