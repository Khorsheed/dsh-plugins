# Agent Note: 在 WebKit 打开官方扫码邀请和配对页

Status: implemented

## Problem

扫码器拒绝官方邀请片段，还会取消提供配对的匿名 HTML 页面。

## Decision

HTTPS 根地址接受单一 login=qr 查询参数及 32 字节凭据的 base64url 片段。确认后首次导航使用完整链接。预览、偏好和手动重载只使用干净地址。允许同源根地址显示 HTML 登录页。

## Alternatives considered

**重试初始链接。** 结果未知时，凭据可能已成功兑换。

## Consequences

原 Token 链接保留重试。新壳需要重新构建。解析器测试和模拟器构建未覆盖真机相机投递。
