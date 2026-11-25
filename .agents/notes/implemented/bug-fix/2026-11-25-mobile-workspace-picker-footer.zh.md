# Agent Note: 将 iPhone 的添加工作区操作固定在列表下方

Status: implemented

## Problem

在 iPhone 上，工作区弹层把「添加工作区…」画在文件夹行之间，下一行文件夹与它明显挤在一起。同一个宿主 footer 在 iPad 上正常。Mobile 已依赖带 max-height 的 flex 菜单和中部 presentation 滚动区，但短屏底部弹层没有给这些区域足够明确的轨道约束。

## Decision

短屏底部弹层改为三行 CSS grid：自动高度的标题区、`minmax(0, 1fr)` 的工作区滚动列表，以及自动高度的固定 footer。该规则只在宽度小于 768px 或高度小于 600px 时生效，保留原有中部 overflow 与 footer 分隔线。

iPad 分支保留既有 flex 布局和居中几何。宿主菜单结构、工作区数据、搜索过滤、添加操作、选择回调与目录流均不改变。

## Alternatives considered

**把所有工作区弹层固定为 75dvh。** 明确高度能约束 flex 子项，但工作区较少时会留下大片空白。Grid 在达到最大高度前仍按内容收缩。

**所有视口都改用 grid。** iPad 布局已经正常，因此新 display 模式只作用于短屏底部弹层分支。

**把添加操作移进搜索标题区。** 这会放弃宿主 footer 的职责，也不利于过滤和长标题布局。修复让操作留在原有 footer 中。

## Consequences

只有工作区列表滚动。「添加工作区…」通过独立分隔线和间距留在列表下方，不再与文件夹共享溢出区域。短屏预设菜单和 iPad 工作区展示不变。

Mobile 构建成功，202 项测试通过、3 项环境相关测试跳过。回归固定短屏媒体查询、显式 grid 轨道、滚动区、footer 分隔线，以及 iPad 媒体查询不包含新 display 模式。真实浏览器几何样例在 390×844 下测得最后一个文件夹底部与列表视口底部均为 752px，footer 从 760px 开始；在 1366×1024 下仍为 flex，保留原 720px 最大高度和居中 transform。真实 iPhone WebKit 验收仍需设备检查，不能用 Chromium 结果代替。

## Related

[首页选择器对齐笔记](2026-11-24-mobile-hero-picker-alignment.md)负责选择器与输入框的水平对齐。本笔记负责工作区弹层内部的垂直分区。
