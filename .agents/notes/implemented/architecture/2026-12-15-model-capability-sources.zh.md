# Agent Note：模型能力来源

Status: implemented

[English](2026-12-15-model-capability-sources.md) | 中文

## Problem

模型 ID 与推理能力来自不同位置。Codex 用执行端点提供 ID，却用原生 `model/list` 提供强度选项，因此新模型可能已经可以运行，却没有任何强度元数据。Claude Code 与 Kimi 也分别维护端点、原生和 scoped 配置的合并规则，没有统一说明哪个来源应当胜出。

具体案例是 `gpt-6.3-astra`：`openai/v1` 只返回它的 ID，没有强度字段；Codex 0.172 的原生目录不含它；较新的官方 Codex 缓存则给出七档强度和默认 `medium`。还有一个边界：端点目录降级时，当前模型只作为配置条目出现，因此仅合并端点条目仍会丢失能力。

## Decision

把模型能力与执行控制分开。`enrichMissingReasoning` 只补完全没有 `reasoning` 的条目，同时匹配可运行 ID 和 `resolvedModel`，不覆盖已有能力或显式空选项。能力来源明确标为 `endpoint`、`cli`、`acp`、`configuration` 或 `official-cache`。用户默认强度偏好保持原有优先级，不冒充能力声明。

Codex 新增显式 `official-cache` 来源，直接读取指定 home 的 `models_cache.json`，不复制凭据。它默认关闭（仍为 `execution`），不把官方模型加入执行目录，也不覆盖执行元数据。合并既发生在端点／原生目录之后，也发生在 broker 补入配置／历史条目之后。成员的 curated 列表使用完整合并目录，成员less 的添加对话框仍只认执行端点。端点验证现在也同时刷新目录。

Claude Code 与 Kimi 使用同一套来源词汇，但不改变现有优先级：端点能力、原生 ACP 选项和 scoped 配置仍然分开。

## Alternatives considered

**升级 CLI 并期待模型自动出现。** 否决：真实 0.172 官方 `model/list` 仍没有 `gpt-6.3-astra`。执行兼容性需要单独验证；0.172 已通过 openproxy 成功执行 `persistent`。

**把官方条目直接加入端点目录。** 否决：官方存在某个 ID 不能证明当前端点提供它。官方只补充执行或配置已经确认的模型能力。

**硬编码每个模型的强度选项。** 否决：新模型会再次遇到元数据陈旧问题，并需要人工维护。

**允许官方来源覆盖执行元数据。** 否决：不同账号和端点的能力可能不同。它只补缺失能力，并保留来源标记。

## Consequences

显式选择 `official-cache` 后，即使执行目录降级，`gpt-6.3-astra` 也能得到 `low`、`medium`、`high`、`xhigh`、`max`、`ultra`、`persistent`，默认 `medium`。`persistent` 已通过真实 0.172 执行并写入 `turn_context`。

其他模型保留原生选项，显式空选项不会被误解为缺失数据。不会在 home 之间复制凭据或模型缓存。

## Testing

单元测试覆盖别名匹配、禁止覆盖、官方缓存刷新、原生目录缺失的配置模型、来源选择及端点验证刷新。端到端探测组合当前中继、Codex 0.172 和官方缓存：成员目录为 `gpt-6.3-astra` 返回全部七档，并保留配置来源标记。另一次真实执行确认了 `persistent`。
