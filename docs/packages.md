# 包地图

> 由 `pnpm map:packages` 生成、`pnpm check:packages` 校验(已进 `pnpm gate`)。**请勿手改**——数字与形态都从各包 manifest 读取。

## 概览

- 包总数:**50**
- 自挂载 bundle(`dsh.bundle.patch`):**44**
- 组合组件(不自挂载,`dsh.composition.component`):**6** — `source-plane-library` 5、`sub-profile-patch` 1
- 带浏览器半边(`dsh.client`):**32**
- 整合 profile(默认安装单元):**1** — `eval`

**安装单元是 profile,不是单包。** 单包安装是高级路径:自挂载包 `dsh plugin add <pkg>` 即可,
组合组件(下表 `形态 = composition`)必须由 profile 的 preset 行或 provider patch 落位,`dsh plugin add` 不会挂载它们。

## 包

| 包 | 目录 | 版本 | 形态 | 组件 | 客户端 | minHost | 出现在 profile |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `@khorsheed/dsh-ankh-guard` | `packages/ankh-guard` | 0.4.5 | bundle | — | web | 0.1.5-rc.1 | eval |
| `@khorsheed/dsh-asset-manager` | `packages/asset-manager` | 0.1.0 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-asset-suite` | `packages/asset-suite` | 0.1.0 | bundle | — | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-basic` | `packages/basic` | 0.1.2 | bundle | — | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-bundle-local-agent` | `packages/bundle-local-agent` | 0.3.3 | bundle | — | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-canvas` | `packages/canvas` | 0.6.0 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-canvas-novel` | `packages/canvas-novel` | 0.1.0 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-capability-catalog` | `packages/capability-catalog` | 0.2.1 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-capture` | `packages/capture` | 0.1.4 | bundle | — | web | 0.1.5-rc.1 | — |
| `@khorsheed/dsh-client-message-tools` | `packages/client-message-tools` | 0.3.6 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-client-session-title-edit` | `packages/client-session-title-edit` | 0.2.8 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-client-ui-agent-nav` | `packages/client-ui-agent-nav` | 0.1.0 | composition | source-plane-library | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-client-ui-content-preview` | `packages/client-ui-content-preview` | 0.1.1 | composition | source-plane-library | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-client-ui-handwriting` | `packages/client-ui-handwriting` | 0.1.0 | composition | source-plane-library | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-client-ui-panel-kit` | `packages/client-ui-panel-kit` | 0.1.0 | composition | source-plane-library | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-client-ui-voice-input` | `packages/client-ui-voice-input` | 0.1.0 | composition | source-plane-library | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-collaboration` | `packages/collaboration` | 0.1.0 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-context-guard` | `packages/context-guard` | 0.2.8 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-context-lens` | `packages/context-lens` | 0.1.2 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-datasets` | `packages/datasets` | 0.2.0 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-dev-suite` | `packages/dev-suite` | 0.1.2 | bundle | — | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-eval` | `packages/eval` | 0.2.0 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-eval-suite` | `packages/eval-suite` | 0.1.0 | bundle | — | — | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-file-preview` | `packages/file-preview` | 0.4.5 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-game` | `packages/game` | 0.1.2 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-gamedev-suite` | `packages/gamedev-suite` | 0.1.3 | bundle | — | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-inline-html-render` | `packages/inline-html-render` | 0.1.18 | bundle | — | web | 0.1.2-rc.1 | eval |
| `@khorsheed/dsh-lab` | `packages/lab` | 0.2.0 | bundle | — | — | 0.2.0-rc.2 | — |
| `@khorsheed/dsh-learning-suite` | `packages/learning-suite` | 0.1.2 | bundle | — | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-library` | `packages/library` | 0.1.2 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-local-agent` | `packages/local-agent` | 0.2.3 | bundle | — | web | 0.2.0-rc.1 | eval |
| `@khorsheed/dsh-local-agent-claude-code` | `packages/local-agent-claude-code` | 0.2.3 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-local-agent-codex` | `packages/local-agent-codex` | 0.2.3 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-local-agent-dsh` | `packages/local-agent-dsh` | 0.2.3 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-local-agent-dsh-headless` | `packages/local-agent-dsh-headless` | 0.2.3 | composition | sub-profile-patch | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-local-agent-kimi` | `packages/local-agent-kimi` | 0.2.3 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-local-files` | `packages/local-files` | 0.1.5 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-message-timeline` | `packages/message-timeline` | 0.2.9 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-mobile` | `packages/mobile` | 0.2.2 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-quote` | `packages/quote` | 0.1.6 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-reader` | `packages/reader` | 0.3.3 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-room` | `packages/room` | 0.2.6 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-taskpilot` | `packages/taskpilot` | 0.3.7 | bundle | — | web | 0.2.3-alpha.3 | eval |
| `@khorsheed/dsh-transcribe` | `packages/transcribe` | 0.1.1 | bundle | — | — | 0.1.5-rc.1 | — |
| `@khorsheed/dsh-typesafe` | `packages/typesafe` | 0.1.6 | bundle | — | — | 0.1.5-rc.1 | — |
| `@khorsheed/dsh-video-studio` | `packages/video-studio` | 0.1.1 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-video-suite` | `packages/video-suite` | 0.1.2 | bundle | — | — | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-whalesong` | `packages/whalesong` | 0.2.7 | bundle | — | web | 0.1.2-rc.1 | eval |
| `@khorsheed/dsh-worktrees` | `packages/worktrees` | 0.3.4 | bundle | — | web | 0.2.3-alpha.3 | — |
| `@khorsheed/dsh-writing-suite` | `packages/writing-suite` | 0.1.0 | bundle | — | — | 0.2.3-alpha.3 | — |

## 整合 profile

| profile | 直接依赖 | bundles |
| --- | --- | --- |
| `profiles/eval` | 18 | 20 |

## 形态的含义

- **bundle**:包自带 `cordis.patch.yml` 并把该文件列进 `files`,装进 profile 的直接依赖后由
  官方 reconciler 挂载**它自己的** loader 行。
- **preset-composed-row**:模型工具行。由**安装它的 profile** 作为直接依赖引入(与 core 并列),
  它自己声明对 core 的依赖(companion → core,只保证模块可解析);再由 agent preset 的
  `agent.cordis.yml` 按名引用一行,按会话授予。它不出现在 `dsh.profile.bundles` 里,`dsh.bundle`
  声明会把工具自动挂回 profile 根,正是工具拆分要移除的东西。配套 UI/提示词随此行的授予
  自隐,判据与反模式见 [plugin-visibility.md](plugin-visibility.md)。
- **provider-mounted-row**:家族内部共享行,由 provider 的 patch 挂载,或由 provisioner 落位。
- **sub-profile-patch**:patch 只面向被 provision 出来的子 profile,由 provisioner 复制进该子
  profile 自己的 patch 层。

根 `README.md` 的插件表是**精选介绍**,不是完整清单;完整清单以本文件为准。
