# Agent Note: 移动端回前台后对账当前会话

Status: implemented

## Problem

Web 已结束的轮次可能在 Mobile 上仍显示进行中，Web 正在运行的轮次也可能显示为空闲。重连共享 socket 只恢复载体，不保证当前 Session 的列表状态或已经终止的 follow 流恢复。断线期间保留的 `running` 因而看起来像权威实时状态。

## Decision

前台、连接代际、导航和展示信号在 Mobile 布局激活且连接代际就绪时汇入同一个合并执行的恢复协调器。健康的短暂切换不必强制物理重连，但仍会触发对账。一次读取期间收到的新请求会安排一次后续执行，失败的执行允许重试。

每轮先刷新官方 Session 列表，用宿主基线双向纠正 `running`。若主视图 Session 为 `openState === 'error'`，Mobile 获取并等待一个官方 `mobileRecovery` 引用，随后释放；这会重试共享的 `Session.open()` 及其 follow 和 Assistant 基线。正常打开的 Session 继续由官方 Remote journal 自动替换与缺口修复负责。不重放提示词，也不新增第二条事件通道。

连接未就绪时，会话首页中保留的运行行显示「等待同步」/“Sync pending”，不再显示「进行中」/“Working”。

## Alternatives considered

**每次回前台都刷新整页。** 这会掩盖状态问题，却丢失有用的客户端状态、重复启动工作并可能打断交互。现在直接通过官方对象层恢复。

**轮询 Session 状态或建立 Mobile 专属 running 通道。** 轮询增加延迟和第二个权威来源；现有列表基线和 follow 流已经拥有这些事实。

**立即向上游新增公开 `resync` API。** 当前公开的 retain/open 路径已能重试错误状态的 follow，因此这次不需要修改宿主。只有证实存在仍为 open 但无法恢复的另一类情况，才需要单独的上游提案。

## Consequences

Mobile 回前台且连接就绪后，可以收敛 Web 发起的开始与结束状态；已终止的当前 follow 无需整页刷新即可重开。iOS 仍不保证后台实时长连接；恢复只在客户端激活并连接后开始，持续的业务或打开失败会继续显式呈现，不伪装成恢复成功。

包构建与测试通过，190 通过、2 跳过。覆盖错误 follow 重开、健康或无当前会话时不操作、请求合并、失败重试、健康前台不强制重连但对账，以及旧运行标记。

## Related

此前的[前台连接恢复笔记](2026-09-13-mobile-foreground-connection-recovery.md)继续拥有物理重连节奏与五秒后台规则。现有一键 Quick Tunnel 及其运维文档保持不变。
