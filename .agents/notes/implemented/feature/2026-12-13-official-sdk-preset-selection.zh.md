# Agent Note：官方 SDK 预设与选区归属

Status: implemented

[English](2026-12-13-official-sdk-preset-selection.md) | 中文

## Problem

宿主 0.3.0-alpha.1 已提供按预设组合的 SDK 运行时、原生消息引用与选区动作扩展位。Local Agent 过去为每个预设实验准备自定义 headless 组合；Quote 则隐藏官方会话引用动作并重复实现选区和插入。整体替换任一插件都会误删官方没有覆盖的能力。

## Decision

`local-agent-dsh` 新增显式 `sdkPreset`，指定一个官方预设。新驱动通过 `@deepseek-ai/dsh-sdk-client` 和 `sdk-preset` 创建调用方指定 id 的会话，并在后续进程中通过 SDK 恢复它。启动 patch 不含凭据；沿用既有模型路线与磁盘镜像。默认原生 headless/live 驱动不变。

SDK 驱动当前支持 API-key 路线、官方权限行和普通 exec 委派。它不支持按调用切换预设、prompt 级取消、常驻驱动、成员消息桥、账号登录透传、自定义 headless 启动参数或 Messages 搜索。这些场景留在原生 headless/live，或明确失败，不静默降级。评测记录报告 `officialPreset`。

Quote 把官方 `data-text-interaction-source` 区域的选区与插入交给官方 Quote 交互，只在 `conversation.chat.selection-actions` 追加复制。该接口提供文本和会话，不提供文件或行号，因此会话内扩展不从 DOM 推断来源位置。区域外的任意选区菜单保留带来源 chip、公式、复制和第三方动作。官方动作位缺席时，原菜单仍可用于全部区域。[后续官方 SideChat 集成](../simplification/2026-12-13-quote-official-sidechat.zh.md)移除了旧侧边对话桥接，不再呈现第二套侧边会话实现。

Message Tools 保留原位编辑、模型选择、恢复和撤回。SDK serve/interrupt 路径也保留，因为官方协议不能独立取消一个 prompt。

## Alternatives considered

- **用官方 SDK provider 替换原生驱动。** 否决：官方 provider 刻意每次使用新进程与子会话记录，且没有 prompt 级取消，不保留 Local Agent 的实时成员契约。
- **保留两个会话内引用菜单。** 否决：用户无法判断哪个插入口负责选区。只有官方交互区域外的任意文本保留社区菜单。
- **从 DOM 推断行号或文件路径。** 否决：官方动作不提供该事实，会话内动作只传文本和会话。

## Consequences

生命周期不同的官方能力按需启用。本次不升级基线、不部署生产、不发布。旧代码只在有明确能力差异或旧宿主回退时保留，不作为始终启用的第二实现。

## Testing

Provider 用本地模型 fixture 创建真实官方 `ptc` 会话，首个模型请求只含 `run_code`，第二个进程恢复同一会话且历史完整。单元测试覆盖 SDK 创建/恢复、取消及无密钥启动 patch。Local Agent、原生 DSH provider、headless 套件通过。Quote 测试覆盖注册顺序、保留官方动作、选区失效、动作释放、任意文本回退及禁止虚构来源位置。浏览器验收与仓库门禁记录在 `docs/acceptance/sdk-preset-selection-2026-12-13.md`。
