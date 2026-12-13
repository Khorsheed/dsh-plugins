# Agent Note: 在宿主迁移前退役未发布的社区 SideChat

Status: implemented

## Problem

社区 `@khorsheed/dsh-sidechat` 自己维护 agent 会话、日志投影、引用、右栏和浮层。官方 0.2.3 alpha 系列已提供面向普通会话分叉的 Sidechat，再保留一个基础侧边聊天表面，带来的更多是持续兼容成本，而不是有用的默认能力。

官方能力并未证明覆盖社区包更宽的契约：跨插件任意上下文的不透明引用、调用方按回合提供提示段与工具，以及画布特定的呈现方式。直接假定替代会悄悄改变 Quote、Reader 和 Canvas 的行为。这个包从未发布到 npm，不需要再通过一个发布版本做弃用通知。

## Decision

用户于 2026-11-30 决定删除社区包，通用上下文对话能力另行规划，而不是把旧包迁到官方 Sidechat 实现上。

- 删除 `packages/sidechat`、对应 workspace 项、typert 注册与生成的包/发布清单行。源码树之外已有的 SideChat 会话日志和状态不删除。
- 删除 Quote 和 Reader 清单里的退役包引用，以及 Quote 用户文档中的包关系。它们的可选能力探测保持非强制，没有兼容服务时隐藏对应动作；不宣称兼容官方 Sidechat 服务。
- 本地 SideChat 提案按「基础场景已被取代」关闭。画布的通用上下文聊天后续重新规划，不再留成现有集成承诺。
- 本次不迁移 Context Lens，也不删减它的能力。

[M1](../feature/2026-09-16-side-chat-m1.md)、[M2](../feature/2026-09-16-side-chat-m2.md)、[M3](../feature/2026-09-16-side-chat-m3.md)、[agent 选项](../bug-fix/2026-09-17-side-chat-agent-options.md)与[持久化和投影](../bug-fix/2026-09-17-side-chat-fs-deferred-preset-projection.md)的实现记录保留为历史决策；本 note 移除了它们交付的包。

## Alternatives considered

- **把旧包迁到官方 Sidechat。** 否决：官方基础分叉能力不能证明支持社区包的通用上下文、工具和引用契约。只换个名字会掩盖产品与契约重设计。
- **先休眠保留，等替代设计完成。** 否决：用户已经决定退役，继续留包仍要承担宿主迁移、测试和发布簿记。Git 保留了实现，可供后续设计评审查阅。
- **同时删光 Quote 和 Reader 的可选侧边对话分支。** 留给替代设计决定。保留能力探测不会挂载其他插件或增加依赖，也避免提前锁死下一次集成契约。

## Consequences

社区 SideChat 不再可安装，也不再需要构建或迁移。官方 Sidechat 可以独立服务自己的基础会话分叉场景，不再叠加社区表面。本次退役社区包时，Quote 和 Reader 仍保留各自的可选探测。[后续官方 SideChat 集成](2026-12-13-quote-official-sidechat.zh.md)删除了 Quote 已失效的桥接。[最终的社区 Quote 界面](../feature/2026-12-14-community-quote-official-sidechat.zh.md)组合官方 SideChat，[Reader 的清理](2026-12-14-reader-retire-dead-sidechat-remote.zh.md)也删除了失效 Remote。

暂时放弃的是跨上下文的通用引用聊天、画布集成和自定义 transcript/dock。重新引入前必须重新评审需求和官方 API。本源码改动不重写、不删除任何已有日志或状态数据。

被 Git 忽略的本地 `proposals/` 不属于此次提交；在那里记录产品关闭决定，不把本地规划文件变成公开包文档。

## Testing

- 对宿主 0.2.2-rc.5，Quote 和 Reader 构建通过，随后 Quote 110 项、Reader 600 项测试通过。
- `pnpm test:scripts` 通过 414 项（两个无关用例跳过）；包清单、插件独立性、Agent Note 格式和全部 1,003 个双语 sidecar 检查通过。
- 生成的包清单和发布状态均为 50 个包，不再包含 SideChat 行。npm registry 对 `@khorsheed/dsh-sidechat` 返回 404，确认没有需要弃用的已发布版本。
