# Agent Note: 独立协作接入与多人协作套件

Status: proposed

## Problem

目标产品是在同一命名宿主上按成员授权，复用原生工作区和普通 Session，并按需使用 Room。官方 Liveshare 的分享目录排除了核心管理命名空间。这是可选官方插件的策略，不能据此认定宿主无法支持其他授权插件。用户也需要一次安装，而不是手动组装入口、目标端接入和 Room。

## Proposal

下面的拆包与立即制作套件方向已被[collaboration 整体交付计划](2026-11-15-collaboration-integrated-delivery-plan.zh.md)取代：接入纳入 collaboration 内部，Room 保持独立，套件打包暂缓。本记录的机制验证证据继续有效。

`collaboration` 继续负责统一入口和配置 UI；增加可独立安装的目标端接入组件，暂名 `collaboration-access`；Room 保持会话与 Agent 职责。采用独立的非所有者 principal 类型和公开 RemoteAccess/Gateway 接口。不覆盖官方 `share-viewer` 策略、不转发所有者凭据、不修改 harness，也不默认整体 fork Liveshare。集成服务必须可选，不形成循环包依赖。

提供纯 `family` 套件，暂名 `collaboration-suite`，中文“多人协作套件”。将三个成员声明为 dependencies 和 references，复用其 canonical loader rows。套件不注册服务或客户端，也不强制新增会话 preset。安装启用本身不开放入站访问、不自动授权。正式套件制作和发布遵循现有 mainline 负责的整合包流程。

目标端必须运行接入组件，可以由托管开发机镜像预装。之后由一个入口管理连接，无需两端重复日常配置。在一台宿主安装套件不会自动在远端安装。Room 工具仍按会话 preset 授予，不作为 profile 全局行。本地 Agent 提供方及凭据仍属于目标端能力，可独立安装或由已有套件提供。

## Verified seam

针对宿主 `38a6a5c965a`（0.2.2-rc.3）的隔离原型通过 `remoteAccess.registerPolicy` 注册 `development-member`，使用测试认证身份创建 Peer。通过真实 Gateway 调用真实 PluginManager，一名成员可读目录，另一名被拒；条件授权允许修改指定套件的真实 profile 启用状态，拒绝其他套件。原生 ClientAccessState/whenAllowed 可以响应目标权限快照，无需修改原生 UI 源码。

真实 Session Controller 接收两位成员的排队输入，并在 Session 事件中记录各自 principal。注册的 `agent/pre-step` 钩子通过真实宿主 waterfall 复查这些身份，撤销输入被拒绝。目标授权跨重启保留；撤销释放已有 Peer 及其流，不释放另一成员的 Peer。这些是机制验证，不是生产登录、模型推理或完整 Room/local-agent 验收。

真正执行 pnpm 冷安装一个本地 fixture 套件 tarball，带入三个间接成员 tarball。官方 profile reconciliation 只选择直接套件，官方 runtime resolution 找到间接成员，真实 Loader 激活三个服务。同时选择相同独立成员行时，配置合成有重复行，但 Loader 只激活该 canonical ID 一次。重叠套件的完整升级、卸载行为仍需测试。

本地验证产物保留在 `proposals/collaboration-access-spike/`，按仓库规则属于不发布的设计工作区：四个测试文件、九项通过。没有修改正式插件包或运行中的实例。

## Alternatives considered

**只等待官方 Liveshare 增加管理授权。** 当目标必须保持原版官方部署时，仍然需要这条路线；允许目标端安装组件时，本轮验证的独立插件基础能力不依赖它。

**立即复制完整官方 Liveshare。** 暂缓：账号准入、传输、执行限制与前端假设都会成为维护责任。先验证窄组件，尽量复用公开契约；后续若派生代码，保留来源声明。

**只扩大分享目录或隐藏无权限按钮。** 否决：认证 Peer 身份、资源授权、流、排队执行和工具范围均需要目标端执行。原型没有声称开放目录即可解决全部问题。

**将套件做成强制的新模式。** 否决：普通 Session 与现有 preset 继续有效，Room 按需启用，其工具授权保持明确。

## Acceptance criteria

两人通过各自入口进入同一宿主，拥有不同有效权限并使用原生导航。普通 Session 输入和 Room/local-agent 执行保持同一身份。撤销阻止重连和之后未经授权的执行；断线不隐式重发写入。目标插件、设置状态与入口保持独立。正式公网部署前完成真实登录及 TLS/Relay 验收。

安装一个真正的套件可以加载全部成员，保留普通 Session 和已有配置，与单独成员及其他套件共存；禁用、升级和卸载不丢失无关成员。manifest、canonical rows、locale 与兼容性通过现有套件门禁。

## Risks

原型使用测试账号准入和隔离 profile 包，没有生产认证、完整原生管理页面、公网传输、工具执行限制或 Room/local-agent 集成。原生动作粒度和完整页面依赖需要逐接口验证。转发 UI 事件、运行中执行和排队任务必须遵循同一目标策略。任意终端、CLI 执行可能越过 RPC 资源范围，需要单独约束。三个基础成员不会自动提供本地 Agent 提供方，也不会给所有 preset 授予 Room 工具。公网部署仍需要账号基础设施、可达开发机和 TLS 配置。
