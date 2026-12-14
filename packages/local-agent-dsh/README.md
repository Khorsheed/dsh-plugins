# @khorsheed/dsh-local-agent-dsh

[English](README.en.md) | 中文

把子任务交给你电脑上另一个单独运行的 DSH：它有自己的会话和设置，跑完结果回到当前会话，还能接着聊。

有些子任务你想让一个干净的 DSH 来做：不带当前会话的上下文，有自己的会话记录，也不会动到你正在用的这个实例。装上之后，在开发、游戏开发、剪辑这几个模式的会话里，agent 就能把这类子任务交给本机另起的一个 DSH；它的输出实时出现在子会话里，跑完把结果带回来，之后还能在同一个子会话里接着干。

## 能做什么

- **装上就能用**：不用再打开什么开关；委派工具跟着模式走，开发、游戏开发、剪辑模式的会话里才有，其他会话一切照旧。
- **不用另外登录**：它沿用你在当前 DSH 里选的模型，以及已经配置好的 API Key 或 DeepSeek 网页登录，卡片上直接显示凭据能不能用。
- **互不打扰**：子 DSH 的会话、设置和状态都放在单独的目录里，不会出现在你的会话列表里，也不会改动当前实例。
- **过程看得见**：子 DSH 的输出边跑边出现在子会话里。
- **接着聊**：让 agent 追问，或者打开子会话直接发消息，继续的是同一个子 DSH 会话。
- **指定模型**：卡片的「默认模型」里选一个模型，之后每次委派都用它；留空就跟随当前 DSH 的默认模型。
- **常驻模式更快**：默认开着，子 DSH 常驻，停下不杀进程；遇到问题可以在卡片上关掉「常驻模式（live）」，改回每次新起一个。

## 安装

在 DSH 的「插件 → 添加插件」里输入下面的包名，点安装：

```
@khorsheed/dsh-bundle-local-agent
```

本插件会跟着「多Agent协作」套件一起装好（各家本机 agent 共用同一个底座，单装用不起来）；开发套件 `@khorsheed/dsh-dev-suite` 也包含它。装完重启 DSH，在开发（或游戏开发、剪辑）模式的会话里对 agent 说「把这个子任务交给本机的 DSH」。

## 已知限制

- 没有单独的登录：子 DSH 只能用当前 DSH 里配好的模型凭据。
- `/dsh` 这组命令只能在网页会话里用。
- 高级配置 `sdkPreset` 可选用官方 standard / chat / ptc / minimal / cordis 组合；它每轮使用独立 SDK 进程，支持同一会话续接，但不提供常驻驱动、成员消息桥或账号登录透传。API Key、默认的常驻模式和原有 headless 路径保持兼容。

## Compatibility

需要 DSH 0.2.3-alpha.4 或更新版本，已在 0.3.0-rc.2 上验证；更早宿主请使用上一发布线。委派会话默认固定使用 DeepSeek Search API 与本地 HTTP 抓取，不跟随 0.2.2-rc.5 的模型路由搜索默认值；高级配置可在 rc.5 上显式改用 Messages 搜索，已在该版本上验证。常驻模式的当前轮次支持插话；单次 exec 仍按顺序排队。官方上下文压力投影已编进发布产物，加载 provider 不需要 token-meter，也不会读取其 TypeScript 源码。

## 给开发者

- 配置项、子 profile 的准备方式、权限档、默认模型的取值、常驻驱动和容器内委派等细节，都在[完整参考](https://github.com/Khorsheed/dsh-plugins/blob/main/packages/local-agent-dsh/docs/reference.md)里。
- 单独安装要连同底座一起点名：`dsh plugin --profile web add @khorsheed/dsh-local-agent @khorsheed/dsh-local-agent-dsh`；子 DSH 由 `@khorsheed/dsh-local-agent-dsh-headless` 提供，会自动跟着装上。
- 隶属 [dsh-plugins](https://github.com/Khorsheed/dsh-plugins)，问题与贡献请到该仓库；变更见 [CHANGELOG.md](CHANGELOG.md)。
