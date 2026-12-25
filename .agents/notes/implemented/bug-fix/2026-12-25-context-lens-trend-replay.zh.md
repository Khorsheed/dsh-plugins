# Agent Note: 在 Context Lens 趋势测试里回放一轮完整回答

Status: implemented

## Problem

[会话面板改动](../feature/2026-12-25-context-lens-session-context-section.zh.md)之后，真实组合的趋势测试等待请求明细按钮超时。测试没有配置回放，产生了一个失败轮次，缺少最终回答下方的操作按钮。全仓检查因此中断。

## Decision

两种测试配置都使用宿主 lifecycle-chrome 回放完成一次对话。保留所有趋势与浏览器断言。只修改测试。

## Alternatives considered

失败轮次中打开会话面板也没有查看详情的入口。

## Consequences

请 Context Lens 维护者复核。测试使用逐条消息的入口，依赖上游 lifecycle 样本。校验趋势数据和渲染的图表，不拿其他场景的整份会话作为比较基准。
