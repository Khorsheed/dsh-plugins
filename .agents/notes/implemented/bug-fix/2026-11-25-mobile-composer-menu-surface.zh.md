# Agent Note: 移动端 composer 菜单使用不透明表面

Status: implemented

## Problem

Room 协调者切换以及其他 composer 或 Hero 菜单在被 Mobile 改为浮层后，仍继承宿主的半透明菜单材质。菜单叠在毛玻璃 composer 内时，对话正文会透出，在明暗两种主题下都难以辨认。桌面 Web 没有这组 Mobile 定位和玻璃样式。

首次修复虽已部署，但选择器限定在 `data-composer-card`。Room 的 `conversation.composer` takeover 位于官方 InputBar 卡片之外、共享的 `data-composer-seat` 之下，因此真实协调者菜单仍然半透明。首次浏览器验收把探针插入官方卡片，没有覆盖 takeover 分支。

## Decision

Mobile 的共享菜单规则保留浮层几何和触屏尺寸，同时把 `--dsw-menu-surface-fill` 重绑到由主题提供且不透明的 `--mobile-face`。规则关闭菜单额外的背景模糊，并为卡片设置不透明背景、主题前景色、边框和阴影。规则使用宿主已有的 `data-composer-seat` 锚点，同时覆盖官方 InputBar 和当选的 composer takeover，并保留 Hero 席位。Mobile 不依赖 Room，也不修改宿主或 Room 源码。两种主题都不写死颜色。

## Alternatives considered

**只修 Room 的协调者菜单。** 否决，因为问题来自 Mobile 的共享 composer 菜单规则，同席位的其他菜单也受影响。Room 专属选择器只会重复修复，不能消除这一类问题。

**覆盖文档中的所有 `[role=menu]`。** 否决，因为无关的会话、面板和插件菜单拥有不同的几何与材质决策。官方 composer seat 能覆盖受影响的浮层，不需要全文档覆盖。

**保留半透明材质并增加模糊。** 否决，因为嵌套的移动端玻璃表面仍然难以阅读，还会增加背景滤镜依赖。移动端浮层改用已有的不透明 mobile face。

**为明暗主题写死颜色。** 否决，因为宿主已经拥有明暗色板，菜单必须跟随主题切换和自定义别名。

## Consequences

移动端 composer 和 Hero 菜单以可读的不透明表面取代半透明材质。桌面渲染、Room 协调者交接、Remote 调用和菜单选择行为均不改变。

## Testing

Mobile 构建通过，216 个测试通过、1 个按环境跳过。样式用例在旧的 card-only 选择器下先按预期失败，再在 composer-seat 规则下通过。浏览器验收在隔离宿主中挂载 Mobile 与 Room，提升真实 Room、加入第二名成员并打开实际协调者切换菜单，确认菜单位于 `data-composer-card` 之外、`data-composer-seat` 之内。两种主题下菜单与材料层均同色且不透明，背景模糊关闭，页面无错误。真实 Workspace picker 浏览器用例也通过。
