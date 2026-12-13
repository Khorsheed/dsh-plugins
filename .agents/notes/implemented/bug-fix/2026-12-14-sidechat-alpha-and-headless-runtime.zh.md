# Agent Note：SideChat 固定到已验收 alpha，并保留 headless 运行时依赖

Status: implemented

[English](2026-12-14-sidechat-alpha-and-headless-runtime.md) | 中文

## Problem

组合验收实例暴露了两个打包失败，这是单元测试和较小的 Quote fixture 没有覆盖的。

Quote 的可选 SideChat peer 使用 `^0.3.0-alpha.1`，注册表因此在 alpha 宿主旁解析出 `0.3.0-rc.1`。兼容闸发现 SideChat 的 Agent 与 Session peer 要求 rc.1，便禁用了它。官方客户端和 Remote 都没有加载，社区侧聊动作正确地保持隐藏。

headless 的 `startup.js` 直接 import `commander`，但 `pack-dist` 会删除未在 `dsh.runtimeDependencies` 中显式保留的普通运行时依赖。tarball 因此遗漏 `commander`，组合中的 headless 启动和运行行没有激活。

## Decision

可选 SideChat peer 在客户端组合仍镜像该 alpha 契约期间固定为 `0.3.0-alpha.1`，不静默解析 API 和 Session 生命周期不同的新版本。未来宿主升级必须重新评审并显式移动这个 peer。

headless 清单通过 `dsh.runtimeDependencies` 声明 `commander`，让 `pack-dist` 为安装方保留它。两个包的运行时代码都不需要改变行为。

## Alternatives considered

- **强行启用不兼容的 SideChat 包。** 否决：官方兼容闸正确地阻止 rc.1 的 Agent 和 Session 契约混入 alpha 宿主。
- **把宿主升到 rc.1 消除警告。** 否决：目标是已评审的 alpha，未经评审的基线跳跃不是打包修复。
- **只在验收安装器里补一个 commander 链接。** 否决：这会掩盖真实 tarball 缺陷，而不是修复用户的安装。
- **让 peer 继续浮动以兼容未来版本。** 否决：适配依赖已评审行为，浮动不等于对未知版本的兼容证明。

## Consequences

组合会解析到与验收宿主一致的 SideChat 版本，官方客户端可以正常通过兼容准入。独立安装 headless 时会得到直接的 `commander` 依赖，不再依赖其他包偶然提升该依赖。

这些修改只影响打包和依赖解析，不改变运行行为。本次不合并整体基线、不部署生产、不发布 npm、不 push。

## Testing

修改清单后，Quote 的 112 项测试和 headless 的 63 项测试通过。锁文件中的 SideChat 只解析到 `0.3.0-alpha.1`，不再是 `0.3.0-rc.1`。`pack-dist` 按运行时依赖契约保留 `commander`。修正后的组合实例验证官方 SideChat 和 headless 都能实际启动，而不只是打开首页。
