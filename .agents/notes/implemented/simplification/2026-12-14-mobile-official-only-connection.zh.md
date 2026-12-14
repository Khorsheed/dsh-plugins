# Agent Note：Mobile 删除旧连接回退

Status: implemented

[English](2026-12-14-mobile-official-only-connection.md) | 中文

## Problem

[官方设备生命周期迁移](../feature/2026-12-13-mobile-official-device-lifecycle.md)保留了 `ConnectPhone`、`/api/mobile/connect` 和本地二维码生成器，作为旧宿主回退。部署基线提升到宿主 0.3.0-alpha.1 后，这条路径在正常使用中不可达，却仍随包发布源码、文案、测试和 `qrcode-generator`。继续保留会重复 SideChat 退役后的问题：唯一有效后端已经迁移，旧接口仍留在仓库里。

公网隧道不是旧能力。隧道监督、可达性检查、同源动作校验、移动布局和 iOS 壳仍是官方设备生命周期没有替代的社区能力。

## Decision

Mobile 最低宿主版本提升至 0.3.0-alpha.1。官方远程连接与 Device Hub 负责二维码配对、批准、逐设备撤销和在线状态。客户端只注册官方远程连接设置扩展；删除旧设置页、`/api/mobile/connect`、浏览器二维码生成、对应文案、`qrcode-generator` 及旧行为测试。

删除 `src/connect.ts`、`ConnectPhone.tsx` 和 `login-qr.ts`，但保留隧道仍在使用的 `reachability.ts`，并把 `sameOriginAction` 移入隧道监督器。Host 保留 `/api/mobile/tunnel`、`/api/mobile/directories` 和 `/api/mobile/handshake` 三条现有路由。握手仍是只读能力发现，不创建凭据。

测试改为证明官方握手和浏览器会话认证，并明确旧接口返回 404。文档与兼容元数据只描述官方远程连接路径。移动布局与 iOS 保留既有真机限制，不宣称原生 Keychain 配对或推送。

## Alternatives considered

- **保留旧宿主回退。** 否决：新最低宿主已提供官方生命周期，用户也明确要求在部署前删除无用旧路径，而不是无限期保留。
- **删除所有连接相关模块。** 否决：这会误删仍在工作的隧道监督和 origin 检查。本次只退役旧配对实现。
- **为 iOS 壳保留二维码生成。** 否决：壳使用浏览器认证和官方配对，不存在需要已删除生成器的原生 Keychain 配对流程。

## Consequences

Mobile 只有一个连接入口：官方远程连接，社区隧道控制附着其上。包不再安装二维码依赖，也不再携带另一套登录 UI。旧宿主应停留在较早的 Mobile 发布线，而不是在新发布线里隐藏一条旧路径。

本次包清理不合并整体基线、不部署生产、不发布 npm、不 push。已有官方设备会话和配对不迁移、不删除。

## Testing

Mobile 干净构建通过，全部 211 项测试通过，另有 3 个既有条件跳过。真实宿主组合返回官方 `devicePairing: true`、`official-device-hub` 和 `authentication: 'official-browser-session'`，旧 `/api/mobile/connect` 返回 404。隧道同源校验与可达性测试保持通过。锁文件只移除 `qrcode-generator`。

## Related

[纯客户端 Mobile](../simplification/2026-12-14-mobile-browser-only.zh.md) 退役了剩余的隧道和 HTTP 接口。
