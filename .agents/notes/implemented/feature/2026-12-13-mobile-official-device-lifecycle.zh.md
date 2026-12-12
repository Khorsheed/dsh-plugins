# Agent Note：Mobile 官方设备生命周期

Status: implemented

[English](2026-12-13-mobile-official-device-lifecycle.md) | 中文

## Problem

Mobile 过去有独立的连接页面与可复用的进程 token 二维码，而宿主 0.3.0-alpha.1 已提供一次性二维码邀请、管理者批准、逐设备撤销和浏览器在线状态。为了替换旧流程而删除移动布局、隧道守护或 iOS 壳，会误删官方不覆盖的行为。对所有宿主都隐藏旧页面，也会破坏旧宿主的登录回退。

## Decision

新配对与设备管理使用官方远程连接和 Device Hub。`settings.remoteConnection.extensions` 在官方设备目录后追加一个“远程隧道”分区。官方能力缺席时，保留原“连接手机”分区与登录链接宿主路由作为回退，因此两个连接页面不会同时出现。

移动握手仅在两个官方服务都可用时报告 `devicePairing: true` 与 `official-device-hub`。宿主侧直接探测 `remoteConnection` 与 `deviceHub`；`remote.remoteConnection` 与 `remote.deviceHub` 仅是浏览器代理。二维码邀请不等同于 iOS 原生配对凭据；App 仍使用浏览器认证，不实现 Keychain 配对或消息推送。文档分别描述两条生命周期路径，不再声称没有设备管理。

隧道分区保留现有守护进程及 off/starting/ready/recovering/error/unsupported 状态。语义行沿用 Mobile 自己的面板 token，不依赖 panel-kit，符合独立性检查。读取失败可重试，starting/recovering 仅在未稳定时轮询，组件卸载时停止读取。验收不启动真实隧道。

旧二维码编码器、Connect phone 组件和登录链接宿主路由在迁移期保留为兼容代码。是否最终删除留待基线升级与用户体验决定，不是使用官方能力的前置条件。

## Alternatives considered

- **保留两个连接页面。** 否决：登录状态重复，用户无法判断二维码与设备撤销由谁负责。
- **现在删除全部旧登录代码。** 否决：旧宿主会失去原有回退；回退只在官方远程连接缺席时挂载。
- **替换移动布局或隧道守护。** 否决：官方配对不提供自适应布局、Quick Tunnel/命名隧道守护、APNs 或 iOS 桥接。
- **引入完整的官方设置组件树。** 否决：局部 Slot 类型声明避免引入渲染器、资源与样式依赖。可选的 remote-connection 仍是 peer 能力，不是新的运行时分叉或强制 UI 替换。

## Consequences

新宿主使用官方一次性二维码、批准、逐设备撤销与浏览器在线状态，隧道控制位于同一设置页。旧宿主保留原登录路径。移动布局、Room 集成、目录流程与原生壳不变。没有部署生产、发布、启动公网隧道或宣称完成真机验收。

## Testing

Mobile 构建及全部 41 个测试文件通过：250 项通过，3 项既有条件跳过。覆盖隧道控制、失败重试、非法响应、轮询释放及两种握手状态。验收实例使用隔离 DSH_HOME 与框架信任的本机域名，地址解析到 loopback，不启动公网隧道。浏览器配对、批准、撤销及回退行为与真机验收分别记录。
