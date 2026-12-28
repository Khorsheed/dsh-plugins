# Agent Note: 在无头 Chrome 中启用软件 WebGL

Status: implemented

## Problem

积累 522 个本地提交后的首次推送在 CI 的 12 个 Game 3D 浏览器检查中失败。Ubuntu runner 的 Chromium 无法创建 WebGL 上下文，游戏一直不就绪，冒烟检查报告空白。相同检查在 macOS 开发机上通过。`ChromeChecker` 未选择软件渲染器，也未显式允许 SwiftShader，而当前无显示环境的 Chromium 需要这项显式授权。

## Decision

启动无头 Chrome 时加入 `--use-gl=angle`、`--use-angle=swiftshader` 和 `--enable-unsafe-swiftshader`，选择 ANGLE 的 SwiftShader 软件实现并允许其用于检查。首次软件渲染的导航等待与浏览器启动共用 30 秒上限，取代冷启动时可能耗尽的 10 秒限制。既有浏览器生命周期、就绪检查、截图与控制台错误断言保持不变。

## Alternatives considered

- **WebGL 不可用时跳过 3D 检查**：否决，这会删掉 CI 需要提供的浏览器覆盖。
- **从失败列表过滤 WebGL 上下文错误**：否决，检查必须真正渲染游戏，不能掩盖启动失败。
- **禁用浏览器沙箱**：否决，渲染需求不需要这么做；改动只涉及软件图形后端。

## Consequences

无显示环境的 CI 和没有可用 GPU 的机器可以通过软件渲染执行真实 3D 检查。软件渲染比正常 GPU 路径消耗更多 CPU，但检查行为与失败报告保持不变。此前“无头 Chrome 不需要图形参数”的假设退役。

## Testing

Game 包使用标准 build 与 test 命令，包括 `tests/three3d.chrome.spec.ts` 的全部 12 个 3D 检查。推送后还由 GitHub 必过的 `gates` 与前瞻 `next-compat` 任务验证。
