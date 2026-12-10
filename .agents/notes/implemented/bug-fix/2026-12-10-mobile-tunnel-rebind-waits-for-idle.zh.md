# Agent Note: Quick Tunnel 信任重绑等待运行中的 Agent

Status: implemented

## Problem

2026-12-10，生产环境一次 Quick Tunnel 恢复在 21:11:49 停止了正在进行的学习会话。持久化的 `turn/end` 原因是 `aborted`，取消原因为 `disposed`，随后写入 `session/end-seed`；它既不是用户取消，也不是模型请求错误。新 sidecar 在 21:11:01 启动，新 origin 在 21:11:53 持久化。`start()` 中 `bind(host)` 先于这次持久化，因此 connection 行的重载正好落在观察到的停止点。[自愈 supervisor](../feature/2026-10-22-mobile-quick-tunnel-supervisor.md) 记录了 WebSocket 重连，却没有记录重载还会销毁运行中的 Agent。

## Decision

supervisor 以结构化方式探测官方 Agent 注册表，不新增包依赖。授予新的 Quick Tunnel 域名前，它等待所有公开状态为 `running` 的 Agent，使用 Agent 公开的 `whenIdle()` Promise，并在每次收敛后重新读取注册表。全部空闲后才重新解析 connection 条目并调用 `configEditor.edit`。宿主重启接管已受信任的域名时在这条等待之前返回。等待期间被取消或停用的启动不会验证或发布过期 origin。

这个门禁把既有重载排到观察到的运行工作之后，并不让重载本身变得无扰。没有 Agent 注册表的组合保持原行为。持续的 Agent 活动（包括后台工作）会推迟公网入口恢复，因为不再为了恢复手机入口而主动牺牲运行中的轮次。

## Alternatives considered

**继续立即重绑。** 否决：公网不稳定会反复终止无关的本地轮次，生产事件日志已经证明了这一点。

**在插件自持的 ingress 里改写 Host 与 Origin。** 否决：这会让远程流量看起来像 loopback，绕过宿主的 authority 与远程权限区分，而不是安全地更新信任边界。

**只等待宿主提供不重载 Connection 的运行时信任更新接口。** 这是移除重载及其准入竞争的结构性方案，但当前支持的宿主没有这种官方能力。在它到来之前让生产故障持续发生不可接受；这个门禁在不修改上游宿主的前提下保护已观察到的进行中工作路径。

## Consequences

只要仍有 Agent 运行，公网入口就可能一直处于 `recovering`。supervisor 在随后的配置写入期间并不持有提示词准入门闩，因此新接纳的轮次仍可能与写入竞争；消除这个剩余竞争需要上述不重载的宿主接口。停用入口仍按原行为立即剔除授权。

## Testing

`tests/tunnel.spec.ts` 证明，隧道死亡后的轮换在 Agent 运行时会启动并探测替代隧道，但不写信任列表；`whenIdle()` 解决后恰好绑定一次。另一条用例证明，接管已受信任的域名既不调用也不等待 `whenIdle()`。

## Related

[detached sidecar 决策](../architecture/2026-10-24-mobile-tunnel-detached-sidecar.md)负责进程生命周期与失败诊断；[连接页恢复决策](2026-10-27-mobile-connect-settles-after-tunnel-start.md)负责浏览器最终的连接信息刷新。
