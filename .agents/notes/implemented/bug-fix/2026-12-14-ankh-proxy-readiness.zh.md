# Agent Note: HTTPS 代理部署保留本机就绪验证

Status: implemented

## Problem

设置 WebApp publicUrl 会改变打印的启动地址。受监督的回环监听器需要自己的官方登录入口来验证 Cookie 交换。守护进程仅处理并脱敏该监听器的精确地址。

## Decision

仅在私有部署显式启用 loopbackReadiness，同时关闭 WebApp 的 printUrl 和 openBrowser。Loader 完成后，受监督进程通过 webserver/entry-url 请求实际监听器的登录地址。只有当前用户独占、与标准输出相符的启动捕获文件能接收该行。浏览器读取公网登录链接时，交接仍保留本机入口。其他部署沿用默认行为。

## Alternatives considered

**用公布的地址验证就绪。** 会引入对外部代理的依赖，也无法证明受监督监听器的身份。原有归属、登录、Cookie、脱敏和 canary 检查都保留。

## Consequences

缺少匹配的提供者或私有捕获文件时不会新增启动行。隔离 CLI 验证了本机 303 交换和认证后 200，捕获内容没有公网凭据。公网可达性需另外检查。
