# Agent Note: 保留普通 Room 输入的已认证作者

Status: implemented

## Problem

原生 Session 输入把 Gateway peer 保存在 `source.principal`，普通 Room 输入却只写 `kind: user`，丢失了作者归属及宿主识别访客输入所需的信息。重试指纹也允许另一位参与者复用已知请求 ID；并发重试可能在首条 dispatch 追加之前同时通过日志检查。

## Decision

`room/postMessage` 在等待接受操作前捕获 `principalOf(ctx.invocation)`，把该身份保留在原生用户消息中，并纳入现有请求指纹。浏览器请求字段不能提供或覆盖身份。owner 和进程内输入保留原有 source 与指纹；非 owner 请求不能匹配没有作者证据的旧 dispatch。身份载荷发生变化（包括署名元数据变化）时，复用已有请求 ID 会保守地判为冲突。

每个 Room 的接受队列将跨连接的日志检查与追加串行化，只等待持久接受，不等待 Agent 完成。接受失败会释放队列；排队期间被取消的调用不会开始接受。协调者选择、点名及普通 Room 派发保持不变，协作不使用纯讨论路径。

## Alternatives considered

**浏览器作者字段或纯讨论 API。** 浏览器不能确立身份，切换讨论路由还会改变普通 Room 寻址协调者及成员的方式。

**只检查重试指纹。** 这不能解决两次接受都尚未追加 dispatch 时的重叠。串行化让检查在跨连接并发下成立。

## Consequences

宿主原生消息归属可以读取普通 Room 的作者，已有 owner 请求 ID 保持兼容。新增测试覆盖并发重试、不同已认证作者、伪造请求字段，以及真实 Gateway 的 Room 资源与撤销检查。Room 全套 746 个测试通过，包构建通过。

这不是完整的参与者发布：测试使用夹具身份和显式测试策略，并非 Relay 登录。CLI 派发身份和排队准入检查现已在[执行账本](2026-11-15-participant-execution-ledger.zh.md)实现。真实认证及按项目授权仍需整体验收；参与者范围沿用目标现有 Agent 配置。保留身份本身并不授权外部 Agent，也不限制其进程权限。
