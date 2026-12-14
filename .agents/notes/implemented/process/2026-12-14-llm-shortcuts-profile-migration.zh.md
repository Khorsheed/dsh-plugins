# Agent Note：迁移生产环境的模型与快捷键覆盖配置

Status: implemented

[English](2026-12-14-llm-shortcuts-profile-migration.md) | 中文

## Problem

两条自定义 profile 覆盖配置被宿主的模块名保护机制跳过。`llm-deepseek` 指向旧的 provider 模块，而不是当前 API-key 实现；`ui-shortcuts` 指向已退役的社区包。DeepSeek 模型目录还使用了已移除的 `imageMaxBytes` 字段，快捷键覆盖则指向已经不存在的 `toggleSidebar` 鼠标配置。

## Decision

保留 `id: llm-deepseek` 和全部四个显式模型别名，把 `name` 改为 `@deepseek-ai/dsh-llm-deepseek-api-key`，并将 `imageMaxBytes` 迁移为 1 MiB 的 `imageTargetBytes`。新字段是编码后的目标字节数，不保证与旧的源字节上限有完全相同的行为。`inputModalities`、`imagePixelBudget` 和 `systemPromptUpdate` 保持不变。

删除 `ui-shortcuts` 覆盖而不是仅改名。当前官方快捷键参考页提供 `sidebar.left.toggle` 和 `sidebar.right.toggle`；现有侧栏按钮和 Shift-Command-B 继续可用，自定义键盘绑定通过官方快捷键编辑器设置。不虚构替代鼠标绑定，也不保留兼容层或第二套 provider 实现。

修改前将生产 patch 备份到 `$DSH_HOME/state/config-migrations/`。不改插件包、凭据、默认模型选择或其他 profile 设置。

## Alternatives considered

- **只修改两个模块名。** 否决：官方快捷键包已没有旧的鼠标设置，只改名会留下看似有效、实则无效的覆盖。
- **删除自定义模型目录并跟随官方 listing。** 本次不采用：用户要求保留现有模型别名。自定义目录仍是固定列表，不自动跟随官方新增模型。
- **另找一条兼容路径恢复旧鼠标行为。** 否决：这会保留过时的配置契约，而不是迁移到官方快捷键模型。

## Consequences

四个别名保留在配置中，API-key 行使用当前官方实现，两条名称不匹配警告消失。旧鼠标覆盖不再假装能控制侧栏。需要其他键盘绑定时可在官方编辑器中设置。自定义模型目录仍不会跟随官方 listing 后续新增的模型；以后是否改回官方目录是独立的产品决定，不在此次修复中暗中改变。

## Testing

`dump-config` 确认 API-key 模块、全部四个别名、两个 `imageTargetBytes` 值、不再存在 `imageMaxBytes`、官方快捷键行，以及两条名称警告均已消失。组合 preflight 通过，watchdog 重启后以 `ready` 和 `canary: pass` 完成。

最小 headless 推理尝试未完成：默认 Kimi 路由没有已配置凭据，DeepSeek 专用覆盖的启动 shell 又没有 `DEEPSEEK_API_KEY`。没有读取或修改凭据文件，因此不把真实模型回复记为已通过，留待用户在已配置的模型页面中验收。
