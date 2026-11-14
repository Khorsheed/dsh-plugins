# Agent Note: 在已认证入口持久化开发机配置

Status: implemented

## Problem

仅存于浏览器的偏好不能在多个客户端提供统一持久化管理入口。装配演示使用实验参与者身份，会拒绝 `credentials/set`；不能简单扩权，把夹具变成真实凭据管理环境。

## Decision

协作包现在把原生所有者的入口身份/名称，以及不含凭据的目标身份/名称/地址，保存在 `$DSH_HOME/state/collaboration/registry.json`。配置项 `stateRoot` 可覆盖目录；没有 DSH_HOME 时使用工作目录的 `.dsh-collaboration`。改名不改变身份。写入要求上次读取的修订号，在进程内串行化，取得独占写锁后原子替换权限为 0600 的文件。已有存储损坏时拒绝操作，不重置。写入中断遗留的锁需要操作者检查，插件不猜测是否可安全删除。

通过公开 Connection 精确 Fetch 路由 API 注册 `/api/collaboration.registry`，宿主会在进入处理函数前拒绝所有非 owner Peer。原有 Host/Origin 和浏览器 Cookie 检查仍由宿主负责。不构造所有者身份、不新增凭据格式、不授予 Room 或目标管理权限。所有者页面通过公开 index-injection 事件取得一个能力标记，现有插件管理页据此读写入口状态；保存等待持久化，失败保留输入，冲突时刷新但不重放过期写入。入口自身不能移除或重复添加为目标。其他页面保留此前的浏览器书签和适配器路径。已有浏览器书签不被静默导入或删除。

独立的 `packages/collaboration/dev/start.mts` 实例使用 4296 端口、原生登录和隔离的持久化 DSH_HOME，包括默认工作区目录。重启保留 profile 的包配置和设置文件。不加载 Room/game 探针或实验 Alice 策略。凭据验收使用唯一的非模型提供方引用，结束后删除，不读取或替换已有模型凭据。保留的装配演示和生产 3080 没有重启或改配置。

## Alternatives considered

**授予演示参与者凭据管理权限。** 这会掩盖身份问题，且配置仍依赖夹具。开发实例改为使用真实原生所有者认证。

**使用公开的独立 RPC 通道辅助接口。** 当前审计宿主中，从插件挂载该接口会报 `cannot get property "webServer" without inject`，消费侧声明 webServer 后仍如此。通用 Connection 辅助接口跨定义上下文访问服务。精确 Fetch 路由在真实挂载宿主中正常工作，且具备所需的 owner 专用边界，因此采用它，不修改宿主检出。以后需要委派权限时，可以用类型化 Remote 替换这个小型所有者配置接口。

**继续将权威配置保存在 localStorage。** 不能保证跨浏览器一致性。此路径只保留为旧书签降级方式，不再是原生所有者的注册表。

## Verification

19 项包测试覆盖持久化/重启、私有文件权限、修订冲突、损坏存储保留、拒绝凭据链接、身份保护、取消请求及管理状态委派。五组真实浏览器开发验收覆盖原生登录与拒绝未认证请求、原插件管理页操作且在新浏览器上下文恢复、拒绝过期写入、测试引用的真实 `credentials/set`/`unset`，以及未改动的原生新会话按钮打开普通对话。这些测试不验证真实提供方密钥或模型回复。

## Consequences

这是[正式开发计划](../../proposed/architecture/2026-11-14-shared-project-native-journey.zh.md#正式开发边界)的第一个实现切片，不是承诺给用户验收的完整版本。[原生目标认证](2026-11-14-collaboration-target-authentication.zh.md)现已单独实现。远端页面保留本地扩展、普通 Session 的真实模型对话、参与者设置权限呈现和 Room 集成仍未完成。可安装包仍通过普通整页导航打开保存的目标，尚未把独立装配实验纳入正式包。Relay 登录/撤权和 Desktop 未验收。没有生产上线或发布。
