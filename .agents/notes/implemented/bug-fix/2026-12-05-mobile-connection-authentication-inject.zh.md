# Agent Note: 移动端在 Connection 旁声明认证服务

Status: implemented

## Problem

在宿主 0.2.3-alpha.3 上，「设置 → 连接手机」能读到隧道状态，但 `/api/mobile/connect` 返回空的 400。路由在只注入 `connection` 的作用域里调用 `connection.admit()`；Cordis 在内部读取嵌套的 `connection.authentication` 时抛出 `cannot get property "connection.authentication" without inject`。原有单元夹具和直接实例化 `HostConnectionService` 的测试绕过了这个带作用域的代理，所以真实组合失败时它们仍然全绿。

## Decision

移动端 Host 入口在注册路由前同时注入 `connection` 与 `connection.authentication`。验收覆盖启动完整官方 Web 与 Token 组合，用启动链接换取 Cookie，再通过真实 HTTP 执行连接信息 GET 和登录链接 POST。另有直接官方注册表用例覆盖公网地址已信任与未信任两种判定。

## Alternatives considered

- **捕获路由异常并返回结构化错误**：不能作为修复。这样只能改善提示，连接信息和二维码仍然不可用。
- **在本地恢复已删除的 `requestRejection` 接口**：否决。`admit` 是当前宿主接口，问题在于调用方漏声明嵌套服务，不是选错方法。
- **修改上游 Connection 服务**：否决。调用作用域声明依赖是宿主现有所有权规则，不需要上游改动。

## Consequences

移动端路由现在声明了准入调用实际读取的全部服务。完整组合测试在旧构建产物上以原始 400 失败，重建后通过，并覆盖官方登录链接生成；准入行为不再只有手工 mock 覆盖。

## Testing

`tests/client-reload.host.spec.ts` 通过真实 Token Cookie 验证 GET 与 POST；`tests/host.spec.ts` 覆盖当前 `Connection.admit` 的信任判定。交付前必须通过包构建与测试、卫生检查和生产部署验收门禁。
