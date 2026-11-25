# Agent Note: 将 iPhone 的添加工作区操作固定在列表下方

Status: implemented

## Problem

在 iPhone 上，工作区弹层把「添加工作区…」画在文件夹行之间，另一个文件夹与它明显挤在一起。同一个宿主 footer 在 iPad 上正常。随后对生产 DOM 的直接检查发现，标题与列表之间还有一个隐藏的、绝对定位的 submenu 锚点：列表实际是第 3 个子元素，footer 是第 4 个，而 Mobile CSS 使用 `nth-child(2)` 和 `nth-child(3):last-child`。因此列表保留 `overflow: visible`；第一轮添加的 grid 无法修复这些未命中的子规则。

## Decision

短屏底部弹层使用三行 CSS grid：自动高度的标题区、`minmax(0, 1fr)` 的工作区滚动列表，以及自动高度的固定 footer。该规则只在宽度小于 768px 或高度小于 600px 时生效，iPad 的 flex 展示保持不变。

`MobilePickers` 将第一个直接 presentation 区域显式标记为 `data-mobile-picker-list`，将另一个不同的最后 presentation 区域标记为 `data-mobile-picker-footer`。CSS 改用这些标记而不是子元素位置，销毁时清理标记。隐藏的 submenu 锚点可以继续绝对定位，不影响列表与 footer 的归属。宿主菜单结构、工作区数据、搜索过滤、操作与目录流均不改变。

## Alternatives considered

**保留位置选择器。** 生产检查已经否定此方案：隐藏锚点使目标列表与 footer 的位置不稳定，必须显式标记归属。

**把所有工作区弹层固定为 75dvh。** 明确高度能约束 flex 子项，但工作区较少时会留下大片空白。Grid 在达到最大高度前仍按内容收缩。

**所有视口都改用 grid。** iPad 布局已经正常，因此新 display 模式只作用于短屏底部弹层分支。

**把添加操作移进搜索标题区。** 这会放弃宿主 footer 的职责，也不利于过滤和长标题布局。

## Consequences

只有工作区列表滚动。「添加工作区…」通过独立分隔线和间距留在列表下方，不再与文件夹共享溢出区域。短屏预设菜单和 iPad 工作区展示不变。

Mobile 构建成功，203 项测试通过、3 项环境相关测试跳过。覆盖真实隐藏锚点 DOM、标记分配与清理、显式 grid 轨道、滚动、footer 分隔线，以及不变的 iPad 媒体查询。在 390×844 下把标记与规则应用到真实生产菜单后，列表变为 `overflow-y: auto`；滚到底时最后一个文件夹与列表底部均为 754px，footer 从 762px 开始，分隔线为 1px。这直接验证了生产 DOM 与 CSS 的交互，但不能替代最后的 iPhone WebKit 验收。

## Related

[首页选择器对齐笔记](2026-11-24-mobile-hero-picker-alignment.md)负责选择器与输入框的水平对齐。本笔记负责工作区弹层内部的垂直分区。
