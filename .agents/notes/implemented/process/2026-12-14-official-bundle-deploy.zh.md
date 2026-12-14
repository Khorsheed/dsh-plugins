# Agent Note：部署官方宿主 bundle 时不改写包名

Status: implemented

[English](2026-12-14-official-bundle-deploy.md) | 中文

## Problem

社区部署流程只接受社区源码目录，并总是执行 `pack-dist --scope @khorsheed`。alpha 的 SideChat 集成需要单独安装官方 `@deepseek-ai/dsh-client-ui-sidechat` bundle。把这个包交给社区打包器会改变其身份，也可能破坏官方 workspace 依赖图；另行调用 `dsh plugin add` 又会绕过部署构建、绿色凭证、组合预检和 watchdog 门禁。

## Decision

在现有 3080 编排器中增加 `--official-package <dir>`。目录必须位于 `DSH_HARNESS` 内，声明官方 `@deepseek-ai/dsh-*` 自挂载 bundle，并提供官方 `bundle` 脚本。流程按包 tsconfig 和 bundle 脚本构建，通过宿主的 `pnpm run test <包目录>/tests` 运行测试，再在该官方工作区调用 `pnpm pack`。它校验 tarball 的包名和版本，并拒绝残留的 `workspace:` 依赖声明。

官方 tarball 保持原身份，使用与社区包相同的生产时间戳命名规则，但直接进入生产 tarballs 目录，不进入 `dist-publish/`。官方登记仍由已构建的 `dsh plugin add` 完成；源码清洁检查在宿主检出上进行，社区源码仍要求本地 main。安装、组合预检、按闸重启、canary 和清理与现有社区流程共用。包测试路径直接传递，不多加 `--`，避免门禁扩大成宿主全仓测试。

## Alternatives considered

- **对 SideChat 执行 `pack-dist --scope @deepseek-ai`。** 否决：社区打包器用于社区产物改名与校验，不应复制官方 workspace 的发布过程。官方 `pnpm pack` 已经负责 workspace 协议展开和官方载荷约定。
- **在部署流程外手工安装一次 SideChat。** 否决：这样 profile 变更没有同等的源码证明、清洁安装、绿色凭证、组合预检和受管 canary，下一次部署也无法复现完整 profile。
- **由 Quote 挂载官方 SideChat 行。** 否决：一个包不得挂载另一个自挂载包。SideChat 仍是独立安装的官方 bundle，Quote 只在它存在时使用公开能力。

## Consequences

生产 profile 可以复现地包含官方可选 bundle，无需改名或修改宿主。社区打包与家族行为保持不变。新选项明确只支持具有上述构建、测试形态官方工作区 bundle，不声称任意包都能走这条路径。

## Testing

部署脚本套件的 423 项测试通过，包括社区与官方包混合打包、登记场景。官方 SideChat 在干净的 `0.3.0-alpha.1` 宿主构建上通过全部 81 项测试。真实 `--official-package ... --no-restart` 流程保持官方身份、展开 workspace 依赖、经 `dsh plugin add` 安装，并以 `preflight PASS` 结束。另一个独立安装的隔离 profile 也在浏览器中正常显示官方 SideChat 卡片，没有激活错误。
