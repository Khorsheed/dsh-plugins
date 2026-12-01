# Agent Note: 保留 Codex 已完成搜索的回执

Status: implemented

[English](2026-12-01-codex-web-search-receipts.md) | 中文

## Problem

Codex 0.172 的 WebSearch 项目带有查询和已完成的搜索动作。app-server 适配器与一次性 NDJSON 折叠都丢掉了这些字段，通用镜像便把缺少结果文本解释成调用被中断；实际上 Codex 已完成搜索，相邻的房间邀请也成功了。

## Decision

在两条传输路径上都把主查询和搜索动作映射到规范化工具行。exec 流从 action 取查询，app-server 项目还带有顶层 query。保留提供方报告的失败标记。action 是本集成能获得的回执，不声称 Codex 暴露了原始搜索命中。

查询与 action 都缺失的调用仍使用原有中断结果占位。此修复不改变真正缺结果的处理，也不改变 Room 派发。

## Alternatives considered

**把所有 WebSearch 都标记为无结果成功。** 否决：会掩盖真正中断的调用。

**编造一段看似成功的搜索答案作为结果。** 否决：提供方没有给出这份答案，已记录的 action 才是诚实的回执。

**把 Room 中的红字当成宿主或邀请失败。** 配对事件否定了这个方向：`room_invite` 成功返回，WebSearch 才是被错误镜像的调用。

## Consequences

完成的搜索显示查询及记录的动作，不再出现虚假的中断提示。真正缺失的结果仍作为错误展示。共享镜像契约不变。

## Testing

适配器测试覆盖带真实 query/action 结构的 app-server `webSearch` 与 exec `web_search_call`。原镜像测试继续覆盖中断情形。证据来自涉事成员的 rollout，不是从红色界面文字猜测原因。
