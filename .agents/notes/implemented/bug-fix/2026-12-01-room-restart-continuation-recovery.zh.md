# Agent Note: 连续重启与冷结算后仍能续跑并回报

Status: implemented

## Problem

事故会话 `session-5d4f0d41-2441-44a7-a085-b7dd43dc3982` 暴露了房间重启恢复的三个故障。打开「重启后自动继续」时，被打断的一轮仍等待人工；续跑轮再次被打断时被 `again` 护栏挡住；成员后来做完后，核心账本已是 `done`、成员会话也有回答，房间却只写了结束边——既没有 `room/speech`，也没有回报给原派活人。

最后一项有两种形状。`journalCore` 根本不回放回复；第二次续跑又把中间的人工续跑消息当作报告源，而报告门不能接受这种来源。第一个自动继续故障还暴露了时间基准问题：`ROOM_MODULE_LOADED_AT` 不是宿主启动时间。切换期间，旧进程可能在新宿主启动后、room 模块加载前才写下打断边，使这条边被误判为陈旧。

首次生产部署又暴露了另一个误判来源。组合预检使用生产 `homesRoot` 启动 local-agent，短命预检进程因此轮换 `.host-process.json`，把自己写成所谓的上一宿主。真实宿主里仍在运行的轮次开始得比这次预检早，于是即使安装了修复后的 room，也仍被当成历史轮次，退回人工续跑。

随后的受控切换还暴露了一个独立的宿主兼容断点。当前宿主移除了 `connection.requestRejection`，并把 Token launch URL 移出 Connection，而 `browser-handoff.ts` 仍把旧方法当作接受 ACK 的前置条件。readiness 与 canary 都通过，但每次 ACK 都停在 `waiting`，直到浏览器交接超时。

适配该接口后又暴露了注入错误。通过可选获取的 Connection 代理读取 `connection.authentication` 需要单独声明注入；创建嵌套的 `ctx.inject` 不会给外层 WebServer 作用域授予这项权限。异常中止了整个请求中间件的注册。`admit()` 内部也受同一规则约束：没有正确作用域，即使请求已进入 handler，真实认证仍会失败。

## Decision

- **有真实进程记录时使用宿主实际启动时间。** `DispatchEngine.view` 从 `localAgent.hostProcesses().current.startedAt` 投影 `RestartFacts.bootedAt`；没有核心或该读取口时才退回 room 模块加载时间。与上一进程启动时间的比较仍会把更早的轮次标为 stale，2026-11-06 事故的护栏保留。
- **预检绝不拥有生产成员状态。** `composePreflightPatches` 把 local-agent 的 `homesRoot` 换成独立临时目录，与早已隔离的 ankh-guard `stateDir` 一致。整棵插件树仍真实 apply / dispose，但 dry-run 不能轮换生产进程记录或恢复真实成员账本。
- **浏览器交接同时支持两套宿主认证契约。** 前置的 `webserver/request` 中间件在只支持 GET / HEAD 的命名路由分发之前处理 POST。当前 `Connection.admit` 处理 401 / 403 / 503，其中 503 明确表示暂时不可用。独立的条件注入只在 `connection` 与 `connection.authentication` 同时存活时保留 Connection 引用，让 `admit()` 及其内部的嵌套认证读取都具备正确的调用作用域。可选 WebServer 集成不直接读取该嵌套属性，在此引用就绪前只使用旧准入 API。旧 `requestRejection` 路径保留。当前 Token 入口 URL 从 `webserver/entry-url` 获取，旧宿主继续使用 `connection.authenticatedUrl`。就绪等待只要求任一准入 API，不再按已删除的方法名等待。`x-ankh-handoff-waiting` 诊断头区分连接缺失、回执为空、awaiting-user、重试、ownership、canary 与 readiness 问题，不改协议正文即可定位具体拒绝原因；路由边界记录未预期异常的堆栈并结束响应，不再挂起请求。
- **原标签页交接窗口默认延长到 60 秒。** `WD_BROWSER_HANDOFF_TIMEOUT_SECONDS` 仍可覆盖。高负载宿主在 8 秒内可能还来不及完成认证、客户端挂载和 ACK，就被判为失败。
- **每一个新轮次都有自己最多一次的自动继续机会。** 普通轮次与正式目标尝试都移除 `again` 护栏。自动续跑再被之后的重启打断时，它是新的一轮，在同一开关下也自动继续一次。`self-restart`、队列暂停、房间暂停与 stale 护栏保留，设置仍可关闭。
- **冷结算补回已记录的回复。** `journalCore` 读取成员的执行记录，只取该执行显式 turn 范围内的 assistant 消息。live 会话与冷持久化读取统一经过 `roomEventOf` 归一化。恢复把非空回复补成一条 `room/speech`，再写投递与运行结局，不重跑执行，也不拿其他轮次的文本；重复恢复不会重复补回复。成员日志无法提供回复时，结局仍正常结算，但不捏造文本。
- **回报沿续跑链找到可报告的源头。** 多次续跑沿 `continues` 回到最初带 `replyTo` 的协调者／成员投递，以最新续跑轮为 `reportFor`，经那条源投递回报。中间的人工续跑不再让接收人查询或报告门断链。

## Alternatives considered

- **保留 `again` 作为崩溃循环护栏。** 否决：它保证短时间两次重启就会停住成员，而记录发起人的 self-restart 护栏已经处理成员自己请求重启的情况。人仍可停止工作或关闭设置；反复启动失败由 watchdog 处理。
- **连 stale 规则一起删除。** 否决：那会重新打开数周前的轮次在后续部署中被唤醒的事故。这里只修正启动时间的取法，上一进程的 stale 判断不变。
- **预检继续使用生产 home，room 特判预检 pid。** 否决：dry-run 早已隔离 ankh-guard 的写入，而 local-agent 除进程记录外还拥有多份耐久事实。在组合边界隔离整个 `homesRoot` 才能消除副作用，而不是让 room 学会识别某一种进程形状。
- **关闭浏览器交接来让切换完成。** 否决：认证后的浏览器交接是生产验收契约的一部分。这里适配当前公开的准入与 entry-url 接口，而不是削弱证据。
- **把回复复制进核心账本，或直接读成员最后一条 assistant 消息。** 否决：成员日志已经拥有这份事实，最后一条消息还可能属于另一个执行。恢复只从该执行记录的 turn 范围取文本，不向核心账本复制第二份。

## Consequences

- 宿主反复崩溃不再要求人每轮都按「全部继续」。这里有意允许每一次新的打断都恢复一次，而不是给整个房间一个终身次数上限。
- 已有的打断记录不改写。只在能读到缺失的回复与结局时补边，升级不会重放已完成的成员工作。
- 续跑回报按最新续跑轮保留一个去重键，同时保留原接收人、任务与正式目标节奏。直接由人派发的轮仍没有回报接收人，但冷恢复后其回复会出现在房间里。

## Testing

- `packages/room/tests/dispatch.host.spec.ts`：宿主进程启动时间与较晚模块加载的区分、连续自动续跑、核心已结算后的回复恢复且不再执行。
- `packages/room/tests/real-core.host.spec.ts`：真实核心的两次重启分别自动继续自己的新轮次；冷房间从持久化成员日志补回核心已结算的回复，不新增执行。
- `packages/room/tests/restart-recovery.host.spec.ts`：第二次续跑经核心恢复后，通过可报告祖先仍回报给原协调者；正式目标在第二次打断后继续运行。
- `packages/room/tests/restart-continue.client.spec.tsx` 与 `plan.host.spec.ts`：其余护栏不变，连续续跑保持自动。
- `packages/ankh-guard/tests/browser-handoff.spec.ts`：当前 `Connection.admit` 能返回 launch URL 并接受认证后的兜底 ACK，503 明确读作不可用；真实 Cordis Connection + WebServer 组合验证 POST 中间件完成注册，真实认证 Provider 接受有效 Cookie 并返回 204 ACK；旧交接用例保持通过。
- `packages/ankh-guard/tests/preflight-drift.spec.ts`：local-agent 的 dry-run `homesRoot` 位于临时目录，且不同于生产成员 home；ankh-guard build 与全部测试 lane（supervise、lifecycle/drift、self-unit、pure、self-process）通过。
- Node 24.22.3 下的完整包门禁：room build 通过，66 个测试文件 / 788 项测试全部通过；`check:plugins` 检查 49 个包通过，1019 个翻译配对与 967 篇 Agent Note 的格式／分类检查通过。

## Related

本篇取代[房间自动继续](../feature/2026-11-06-room-auto-continue-after-restart.zh.md)与[重启恢复收敛](../feature/2026-11-09-restart-recovery-consolidation.zh.md)中的 `again` 部分；细化[自动继续按轮次开始时间判断](2026-11-08-auto-continue-round-start-vs-previous-process.zh.md)的启动时间事实，其上一进程 stale 规则保留。
