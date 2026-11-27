# Agent Note: 隐藏移动端重复的协作间成员标签

Status: implemented

## Problem

宽屏移动端会同时显示 Room 的成员标签和 Mobile 的成员快捷入口。Mobile 原先模拟点击该标签打开 Room 编辑表单，宿主将标签收入溢出菜单后，这条编辑路径也会失败。

## Decision

Room 把现有成员编辑器作为可选客户端服务提供。Mobile 在快捷入口和该服务均可用时折叠重复的可见标签。宿主标签节点提供名称，所以 Mobile 在会话标签栏中按已知的 Room 标签名称查找。恢复桌面布局时恢复标签。

## Alternatives considered

注销 Room 标签可能让协作插件补注册独立的成员标签，而且 Room 注册还持有内嵌真人成员的槽。折叠可见的重复标签可以保留该槽，同时让 Mobile 直接调用编辑器。

## Consequences

快捷入口可以独立打开编辑器。旧版 Room 沿用原有标签与编辑路径。邀请继续复用 Room 的现有入口。
