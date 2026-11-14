# Agent Note: 隔离的双宿主 Room 可行性验证

Status: implemented

## Problem

协作端存在重复实现原生前端、持续追赶宿主的风险。在决定更大的架构之前，需要验证一个前端能否通过原生 typed client 读写不同宿主，并复用已有插件组件。

## Decision

在 `packages/room/dev/multi-host-probe` 保留不发布的实验。默认运行在 3196、3197 启动两个隔离的回环宿主，故意使用相同 SessionId，建立三个独立的 Connection/Registry/Gateway 客户端根和各自认证的非 owner 测试 Peer。原有 GameTab 接收绑定到连接的 API 对象。小型讨论视图通过[宿主授权讨论输入](../architecture/2026-11-09-room-authorized-discussion-input.zh.md)写入真实 Room 日志。

不切换全局共享 transport。适配器使用明确的方法白名单、固定宿主和成员身份、服务端派生作者及各宿主独立凭据。实验 NDJSON 通道转发游戏变化和讨论修订。运行数据和凭据保留在忽略的 `lib/` 中；启动器只停止自己创建的子进程。不安装到生产 profile，不修改上游宿主源码。

显式 `start:agent` 模式在模拟云端挂载现有 local-agent 底座及所选 Codex/Kimi 接入。它把已配置的端点凭据和有序模型名单复制到隔离作用域，停止时删除复制的凭据。Alice 和 Bob 只能派发给 Builder，Viewer 身份不能入队执行。排队和子会话续接由原有 Room 引擎负责。小型监视器读取真实执行状态、工具元数据和回复，不引入新调度器，也不合成模型输出。

## Alternatives considered

嵌入远端页面无法验证原生组件复用和宿主范围的服务身份。重建完整协作端会在核心接口验证前投入过多。使用模拟游戏存储无法证明现有游戏写入和订阅能经过真实 Gateway 工作。

## Consequences

实验不是可交付的协作包。GameTab 尚无公开组件导出，因此直接复用内部源码。凭据和变化通知只是实验适配器，不代表生产成员体系或原生 Session streaming。多个 GameTab 操作明确返回超出实验范围的失败。游戏 localStorage 仍只按项目标识区分；不同宿主的同名项目仍需要命名空间设计。

默认实验不运行模型。显式开启的执行实验验证两个人共享一个 Agent 和项目，不能据此认定多个 Agent 同时写文件是安全的。冷恢复、TLS/OAuth、插件版本协商、完整原生时间线仍需独立验收。实验通过支持采用小型、按宿主隔离的客户端组合，不代表任意原生插件都能安全用于多宿主。

## Testing

工作区构建及 Room 的 63 个文件、741 项测试在本地 rc.3 宿主基线上通过。实验目录中的 `pnpm test` 驱动实际 Chromium 上下文，并把逐项通过的断言写入忽略的 `lib/results.json`；失败运行不能被描述为浏览器验收成功。测试会故意停止自己的本地宿主，因此重跑需要重新启动 runner。

浏览器验收在 `0.2.2-rc.3-38a6a5c` 上通过全部八组：不同宿主的同名 SessionId 隔离、两个人类作者、原有 GameTab 保存到云端且另一成员自动刷新、成员面板重挂载期间延迟写入仍保持原连接、拒绝错误宿主凭据与管理接口、未嵌入远端网页、本地宿主停止后仍能从界面发送且手机宽度能直连云端，以及零页面异常。这只验证游戏策划写入和人类讨论。实验曾把 `game/changes` 误匹配为永久通知流，耗尽浏览器连接；改为精确路由后修复，验收现已显式检查该普通查询调用。

`test:agent` 独立验证真实排队修改、两个浏览器中的过程可见性、作者归属、重试去重和不可修改的夹具测试。独立 Node 与 Chromium 检查验证最终游戏行为。首次 Codex 尝试到达已配置端点，但以 `usage_limit_exceeded` 结束，模型调用数为零；不能计作 Codex 修改成功。纳入最新本地 main 后，Room 的 63 个文件、743 项测试通过。

真实 Agent 验收使用 `kimi-code/k3-256k` 通过：两次完成的执行共享一个子会话；两个观察者都在运行期间看到 18 条工具调用／结果事件；最终游戏同时保留 Alice 的颜色修改和 Bob 的计分功能。Node 与 Chromium 独立验证行为，检查脚本哈希不变，重试没有增加执行。串行性由持久化的 `local-agent/execution` 开始／结束／开始／结束记录证明，并关联两条派发序号。Room 界面的开始时间与耗时投影采用不同的准入／结算边界，相加曾导致并发误报，不能作为串行性的判断依据。

## 原生历史实验

显式启用的 `--native` 模式按宿主/主体组合官方 Connection、Gateway、生成的 Session Remote 与 `SessionEventStream`。实验身份传输通过公开 `typertGateway.wireStream.open` 派发，保留结构化 Remote 错误并支持取消与背压，承载宿主真实 `$events` 代次及 `session/follow` 帧。此模式关闭原有通知循环，展示的消息来自官方历史窗口，客户端不另写回放算法。每个作用域在当前页面内保留切页前的草稿。

`verify-native.mts` 覆盖两个浏览器上下文、真实断网、另一成员持续写入、补齐历史、准确作者、无重复记录、不同宿主相同 Session ID 和 Gateway 拒绝未授权会话。实验不代表完整原生时间线组合、Relay 身份/撤权、服务端重启、刷新持久草稿、不确定提交核对或 assistant token 恢复已完成。独立的[旅程提案](../../proposed/architecture/2026-11-14-shared-project-native-journey.zh.md)定义这些剩余验收。

初次检查发现 Chromium 的离线模拟仍让已有 HTTP 响应继续传事件。验收现在同时设置离线并由服务端销毁已认证 Bob 主体的实际实验流，要求离线期间没有新消息送达、恢复后重新打开 `session/follow`。此前只看状态标记/代次的检查不足以证明恢复，不作为恢复证据记录。

2026-11-14 实测：五组原生流验收通过，实际销毁响应后 Bob 的 `session/follow` 打开两次，恢复时再次发布 `replace`。离线期间看不到新消息；重连后恰好是预期的三条消息，作者为 Alice/Alice/Bob，序号无重复。未授权会话返回 `remote-access/denied`/403，浏览器异常为零。Room/游戏包的定向构建与 Room 743 项测试通过。首次全仓构建因等待共享生成锁而中止，本轮不声称完整全仓构建通过。

原生流改动后，默认模式的八组浏览器验收也再次通过。
