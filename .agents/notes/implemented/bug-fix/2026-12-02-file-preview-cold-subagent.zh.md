# Agent Note: 冷子会话只读恢复，不恢复运行所有权

Status: implemented

[English](2026-12-02-file-preview-cold-subagent.md) | 中文

## Problem

打开子会话生成的 HTML 时可能报 `session … is owned by subagent routing`。`panelSession` 能处理仍挂载的子会话，但冷 Session 会落到通用 TyperT Session lookup，其恢复路径明确拒绝 subagent 拥有的身份。

## Decision

保留已挂载 Session 的快速路径。冷 Session 改用官方 `sessionQuery.observeSession`，关闭投影计算后，按准确的 header 与事件创建未挂载的只读 `Session`。它只读日志，不发布 Session、不恢复 Agent，也不抢占 subagent routing。创建副本后立即释放观察租约。组合没有 `sessionQuery` 时，保留旧的普通 Session lookup 及原有错误。

依赖的是宿主可选的 `sessionQuery`，不是 local-agent。没有 local-agent API、manifest 引用、服务调用或包依赖；会话产物与 local-agent 仍可独立安装。

## Alternatives considered

**捕获路由拒绝后调用 local-agent。** 否决：会制造插件边界禁止的耦合，也无法覆盖原生子会话。

**静默返回无文件。** 否决：真实产物仍不可见，路由缺陷只是被隐藏。

**所有冷 Session 都走通用恢复。** 否决：该路径会取得 subagent routing 所有权，不是只读视图。

## Consequences

子会话的 HTML 与其他产物在其 Session 不再挂载后仍可预览。普通冷 Session 在能力可用时也走官方观察路径。没有写入或运行所有权变化，旧组合保留降级路径。

## Testing

路由测试证明已挂载读取、`sessionQuery` 的未挂载恢复、租约释放、不会调用被拒绝的通用 lookup，以及无 `sessionQuery` 时的降级。既有文件预览组合与真实大 HTML 浏览器测试继续覆盖普通会话和只读面。
