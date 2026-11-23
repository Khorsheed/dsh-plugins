# Agent Note: 宿主 0.2.2-rc.4 与 rc.5 合并为一轮兼容

Status: implemented

[English](2026-11-22-host-022-rc5-adaptation.md) | 中文

## Problem

宿主 rc.4 增加稳定的 `CONTENT_REFUSED` 终止错误并修复 LiveShare 的 Electron worker 启动；rc.5 又把未显式配置的 DeepSeek 模型搜索从 Search API 改为按模型路由的 Messages 搜索。只升依赖会让拒答草稿经消息恢复重新进入模型上下文、静默改变委派与评测的搜索行为，并让新增的账号委派依赖停在旧宿主线。

## Decision

rc.4 与 rc.5 合并适配，只以 `0.2.2-rc.5` 为目标，不单独发布 rc.4 兼容线，也不把必需改动拆成两轮宿主升级。

本仓解析到的 123 个官方 dsh 包（含 6 个账号/LLM 传递包）全部在 `pnpm-workspace.yaml` 钉到 rc.5，lockfile 与两套固定 workflow 使用同一条线。现有宽 peer 范围与各包 `minHost` 不动；只有 message-tools、local-agent-dsh、local-agent-dsh-headless 与 eval-suite 在取得定向运行时证据后推进 `verifiedHost`。

message-tools 识别 `assistant/attempt` 流内的 `CONTENT_REFUSED` 并在恢复时排除该 attempt。普通中断、失败及仅 reasoning 的 attempt 仍按原规则回放。拒答草稿保留为审计记录，但不再经撤回/恢复进入模型 surface。

子 dsh headless patch、独立 eval profile 与 eval-suite 显式保留 `searchProvider: deepseek-search-api` 和 `fetchProvider: http`，使委派轮次与评测装置保持 rc.5 前行为，也覆盖自定义模型网关。普通开发、写作、学习与游戏开发模式继续继承官方自动搜索选择。独立性检查器和 eval-suite 自己的规范只放行这一条非成员 `web` 覆盖，不放行任意 bundle 覆盖。

不退役任何整包或仍有效的上游绕行。reader 的原始抓取提供方、capture、collaboration、local-agent 的中断 wire 与 context-lens 的滚动适配仍然必要。独立产品批随后已将[拒答映射为子代理 `refusal` 与 eval 模型结果](../bug-fix/2026-11-23-subagent-refusal-outcomes.zh.md)，并加入[显式配置的 Messages 搜索与仅限请求的观测](../feature/2026-11-23-explicit-messages-search.zh.md)；这些产品变化没有藏进本轮兼容。

## Alternatives considered

**分别落地 rc.4 与 rc.5。** 否决：变化都在同一宿主线且为增量，共用基线和验收避免把已知消息恢复问题留在中间发布里。

**所有场景都接受按模型路由的 Messages 搜索。** 否决：它会改变成本、Session 事件与结果，自定义聊天网关的地址与凭据也不会自动配置 Messages 搜索。评测需要单独记录装置基线。

**所有社区模式都钉回旧提供方。** 否决：只有委派轮次与评测装置需要行为稳定。其他模式已经通过官方 `tool-web` 传递模型路由，可以直接采用官方默认值，无需新增社区代码。

**因名称相近就退役插件。** 否决：新搜索路由不提供原始 HTML/RSS 选择或渲染抓取，LiveShare 修复也没有增加成员管理、通用插件事件、SDK 中断或公开滚动 API。

## Consequences

第一轮只有基线/配置、一个消息恢复修复和回归覆盖，不部署生产、不发布 npm、不 push、不抬高 `minHost`，也不宣称完整 Desktop UI、生产 Relay/账号、公网/TLS 或真实设备验收。评测配置是有意变更，必须新开 run 并重新 provision，不能与历史 run 静默混比。

## Testing

准确的 rc.5 检出完成依赖安装与宿主根 `pnpm run build`，包括原生 addon 和记录 371 个客户端产物及 `DSH_CLIENT_VERSION=0.2.2-rc.5` 的构建元数据。官方 `dsh-web`、`tool-web`、DeepSeek 流与 LiveShare TunnelWorker 定向套件共 200 项测试通过。

message-tools 通过 14 个文件 / 249 项测试，其中真实 Service/Session 组合证明拒答文本不在恢复后的模型消息中。`local-agent-dsh` 通过 19 个文件 / 253 项，headless 通过 9 个文件 / 60 项，eval-suite 通过 8 项，collaboration 通过 16 个文件 / 98 项，规范脚本通过 394 项，另有 2 个环境相关套件跳过。

真实 `WebRuntime` 对 DeepSeek 模型路由选择 Messages 搜索，对其他及非模型路由选择 Search API，并在显式固定后重新选择 Search API。provision 后的 headless 与 eval-suite `--dump-config` 均含 `searchProvider: deepseek-search-api` 与 `fetchProvider: http`。lockfile 不含 rc.3 或 rc.4 解析。

真实 Electron 44.7.0 进程启动 rc.5 官方 worker，并对本地 Relay 完成 `share-connected`。杀掉 worker 后，替代进程重放注册并再次连接。这是 Electron worker 证据，不是完整 Desktop 产品验收。Electron 产物通过官方镜像选项安装，包内 SHA-256 校验保持启用。

## Related

- [宿主 0.2.2-rc.3 适配](2026-11-13-host-022-rc3-adaptation.md)
- [上游接缝登记处](../../../../docs/upstream-seam-registry.md)
- [验收证据](../../../../docs/acceptance/host-022-rc5-2026-11-23.md)
