# Agent Note：Quote 接入官方 SideChat 并移除旧桥接

Status: implemented

[English](2026-12-13-quote-official-sidechat.md) | 中文

## Problem

[未发布的社区 SideChat 包已退役](2026-11-30-retire-sidechat.zh.md)，但 Quote 仍保留可选的 `quote.addRef` Remote 和对 `ctx.sideChat.openWith` 的宿主探测。官方 SideChat 会挂载 `remote.sidechat` 命名空间，因此安装官方插件后，Quote 可能显示旧动作，但已退役的提供者无法完成调用。宿主 0.3.0-alpha.1 也已完整支持主会话流程：选中消息文本、分叉侧边对话、把引用预填进子会话输入框，再打开官方右侧栏。

保留旧分支因此只会产生重复且无效的手势，而不是兼容性。整体替换 Quote 又会丢掉任意选区的出处、公式投影、引用 chips、发送后的引用卡片、复制和第三方选区动作。

## Decision

[后续社区界面集成](../feature/2026-12-14-community-quote-official-sidechat.zh.md)保留 Remote 删除和官方 SideChat 后端，但在会话内恢复社区竖向 Quote 菜单。下文的“只追加复制”是中间验收结果，不是最终归属决策。

Quote 改为纯 UI 插件，Host 入口仅保留用于安装和客户端发现的空实现。删除其 Remote 服务、`/remote` 与 `/typert` 导出、生成登记、仅供线上载荷的类型和依赖、侧边对话菜单动作及相应测试；`/types` 保留作曲器与引用 chip 辅助类型。

官方 Quote 负责消息引用。另行安装的官方实验插件 `@deepseek-ai/dsh-client-ui-sidechat` 负责侧边对话创建、初始引用、子会话、右侧栏标签页和历史。社区 Quote 只向官方选区动作位追加复制，在两种加载顺序下都不替换两个官方入口。

官方 Chat 交互区域外，社区浮层保留引用到当前会话、复制和第三方动作。它不声称文件或文章可以直接投递到侧边对话；更宽的跨上下文契约需要单独评审需求与官方 API。Quote 不挂载也不要求官方插件。旧宿主保留现有社区引用回退，但不再保留已没有提供者的 SideChat 实现。

本次补充收窄了[此前的选区归属决策](../feature/2026-12-13-official-sdk-preset-selection.zh.md)：会话内旧的可选桥接由官方 SideChat 取代，而不是再增加一套社区会话存储。

## Alternatives considered

- **把 `quote.addRef` 改接到官方 `sidechat.fork`。** 对消息选区否决：官方插件已经实现创建、草稿插入、标签页定位、持久化和引用回主会话。平行适配会重复生命周期行为，并仍然留下两个侧聊动作。
- **同时保留新旧 SideChat 集成。** 否决：旧提供者已经不存在，旧探测只会显示点击后拒绝执行的手势。普通 Quote 保留旧宿主回退，已退役的 SideChat 不保留。
- **现在恢复所有任意上下文的 SideChat 能力。** 否决：官方消息选区并未证明支持退役包的通用上下文、提示段、工具和画布契约。本次明确不承诺文件或文章投递到 SideChat。

## Consequences

用户另行安装官方 SideChat 即可获得原生的消息到侧边对话流程。Quote 仍可独立安装，引用到当前会话、任意选区、公式、出处、复制和扩展能力均不减少。

失效的公开 `quote` Remote 命名空间及其线上类型被删除，而不是作为死兼容表面保留。Quote 从不拥有 SideChat 日志，本次源码清理不删除任何会话数据。官方 SideChat 仍是实验功能，除非显式安装，默认 profile 不包含它。本次不升级基线、不部署生产、不发布 npm、不 push。

## Testing

在宿主 0.3.0-alpha.1 上，删除 Quote 旧构建产物后，Node 24 干净构建通过；生成的 `lib/` 不含 typert 产物或旧 Remote 引用。全部 105 项 Quote 测试通过，覆盖官方与社区的两种注册顺序、保留官方 Quote 和 SideChat 动作、只释放社区条目、选区失效时的复制行为，以及不变的任意选区路径。锁文件只移除已删除桥接所使用的依赖。

真实浏览器组合通过官方包自己的 patch 安装 SideChat。验收确认消息选区菜单恰为官方引用文本、官方侧边对话和社区复制；选中文本进入子会话草稿且不自动发送；可以输入追问；固定侧聊回复可引用回主会话；官方会话面板只有一条 SideChat 记录；聊天外菜单只有引用到当前会话和复制。任意文本与剪贴板内容逐字一致，菜单位于视口内。fixture 直接创建助手回复，不调用真实模型。结果记录在 `docs/acceptance/sdk-preset-selection-2026-12-13.md`。
