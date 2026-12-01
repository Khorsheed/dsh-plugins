# Agent Note: Context Lens 接受压缩后的系统提示替换

Status: implemented

[English](2026-12-02-context-lens-compacted-system-replacement.md) | 中文

## Problem

长会话可能先只显示 `2 / 2`，随后报 `Invalid context surface replacement at event 1533`，但官方统计仍有全部轮次。事件 1493 的官方压缩移除了包含第 469 条 system message 的范围，事件 1533 又更新这条提示。Context Lens 要求替换目标仍在内存 surface 中，于是把整份日志判为不可读。轮次切换器还优先使用已加载的序号总数，而不是全日志 `range.last`，把当前窗口误当成整个会话。

## Decision

普通消息继续严格校验范围顺序与缺失目标。仅对 `system/message`，允许后续替换引用已被压缩移除的旧提示：端点还在就替换剩余端点，整段目标已消失就把新提示接入当前内容。不会伪造旧目标，也不会放行非法的用户消息替换。

切换器分母优先取 `range.last`，其次才是已加载序号总数。分子仍是当前选中轮次，未加载范围保留原加载手势。

## Alternatives considered

**所有替换目标缺失都放行。** 既有回归测试否决：非法的用户消息范围仍必须失败。

**忽略不可读日志或只保留最新两轮。** 否决：会隐藏有效历史，违反不削减 Context Lens 能力的决定。

**分母继续使用已加载总数。** 否决：窗口不等于全日志。

## Consequences

带官方压缩与后续提示更新的有效长日志可以正常读取，检查能力不减少。切换器按真实最后一个宿主轮次显示分母，不再按捕获窗口大小。非法的非系统替换仍抛出原错误。

## Testing

lane  fixture 复现 1493/1533 顺序并验证当前提示保留。面板 fixture 在 `range.last = 103`、`total = 2` 时断言 `2 / 103`。用户的完整 v4 日志也直接折叠成功：222 个已完成请求、45 条保留的当前消息，无 surface 错误。既有非法范围与组合测试继续执行。
