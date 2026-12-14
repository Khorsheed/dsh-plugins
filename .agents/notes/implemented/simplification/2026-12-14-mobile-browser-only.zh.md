# Agent Note: Mobile 只负责客户端呈现

Status: implemented

## Problem

[官方登录迁移](2026-12-14-mobile-official-only-connection.zh.md)保留了[隧道监督](../feature/2026-10-22-mobile-quick-tunnel-supervisor.zh.md)和[独立进程](../architecture/2026-10-24-mobile-tunnel-detached-sidecar.zh.md)。更新可信域名可能重载正在进行的工作，而官方扫码地址仍是回环地址。移动端还提供了第二套目录接口。

## Decision

宿主入口仅供加载器发现。Web 管理地址、登录、配对、在线状态和退出。移除设置扩展、请求拦截、守护进程、旧部署参数和四条历史 HTTP 路径。宿主声明 browse 后，触控目录流程使用官方列表、主目录、面包屑和取消信号。原生或未知后端保留官方流程。

## Alternatives considered

**单独发布隧道插件。** 临时域名仍需同步变更公布地址和信任，部署者可以提供固定入口。

**保留目录接口。** 重复宿主的授权判断，且绕过宿主的后端选择。

## Consequences

升级前等待 Agent 空闲，停用旧入口并核查遗留临时授权。公网转发独立部署。可达的非回环地址和对应信任启用官方二维码。[新版 iOS 壳](../bug-fix/2026-12-14-ios-official-invitations.zh.md)能处理邀请。只提供原生选择器的宿主无法通过移动端远程浏览目录。
