# Agent Note：Reader 删除失效的 SideChat Remote

Status: implemented

[English](2026-12-14-reader-retire-dead-sidechat-remote.md) | 中文

## Problem

[社区 SideChat 退役](2026-11-30-retire-sidechat.zh.md)后，Reader 仍保留可选的 `reader.quoteToSideChat` 路径。它探测 `ctx.sideChat.openWith`，但已经没有任何包提供这个服务。对应 Remote 方法、`hasSideChat` 能力字段、客户端适配、示例和测试替身因此都在描述一条永远不可能成功的桥接。

文章引用已经有受支持的路径：[社区竖向 Quote 菜单组合官方 SideChat](../feature/2026-12-14-community-quote-official-sidechat.zh.md)，保留 Reader 声明的文章标题和位置，不需要第二个 Host Remote 或会话存储。

## Decision

删除 Reader 的 `quoteToSideChat` 服务与 Remote 方法、`hasSideChat` 能力字段、客户端契约与适配、`SideChatSeam`、精简示例字段及相应测试替身。兼容和开发文档同步移除这项旧能力，不再把它写成仍可降级的功能。

Reader 保留条目级「引用」按钮、文章正文、笔记和所有无关行为。文章进入侧边对话由社区 Quote 浮层与官方 SideChat 负责，使用声明的 `data-quote-source` 和 `data-quote-ref`，不再经过 Reader 的旧 `openWith` 适配。退役的通用 prompt、工具、画布和 pending-ref 契约不恢复。

## Alternatives considered

- **保留探测等待未来提供者。** 否决：已经没有受支持的提供者，永久返回 `unavailable` 不是优雅降级，且新的 Quote 路径已经可用。
- **把 Reader Remote 改接到官方 `sidechat.fork`。** 否决：这会重复新的社区 Quote 组合层及其出处和引用 chip 行为，没有新增能力。
- **为了线上兼容保留 `hasSideChat: false`。** 否决：这会让人误以为仍在协商一个真实能力。删除无用字段和方法才能如实表达 API 边界。

## Consequences

Reader 不再暴露必然失败的 SideChat API。用户选中文章文字后，使用与会话和文件相同的社区菜单进入侧边对话，官方 SideChat 持有结果会话和历史。Reader 的 Host Remote 继续服务阅读、来源、正文、翻译、笔记和缓存等真实契约。

Reader 从不拥有 SideChat 会话，因此不需要迁移或删除数据。本次清理不合并整体基线、不部署生产、不发布 npm、不 push。

## Testing

在宿主 0.3.0-alpha.1 上，单包 typert 生成与干净 Reader 构建通过，全部 614 项 Reader 测试通过，包括移除旧字段后的宿主启动和 Remote 能力检查。全仓源码扫描不再有 `ctx.sideChat`、`reader.quoteToSideChat` 或 `openWith` 集成调用。旧端点已从重新生成的 Remote 类型和构建产物中移除。
