# Agent Note：Codex 压缩与用量保真

Status: implemented

[English](2026-12-15-codex-compaction-and-usage-fidelity.md) | 中文

## Problem

Codex 0.172 会写入完整的压缩记录，但 live 驱动只保留完成时间，并把用量标为未记录。Context Lens 因而显示 0.0s、无摘要、无用量，还会把自动压缩误标为手动 `/compact`。特殊的压缩后 checkpoint 也会把此前的上下文大小覆盖为 0。

用量统计还漏掉了两类真实调用：自动压缩，以及没有可映射条目的调用。生产一轮中的 228,998 token 差额可以精确拆成压缩的 179,169 和一次 `ImageView` 调用的 49,829。宿主子智能体卡片的标准 `tokenUsage` 投影看不到这些调用，而房间的 CLI 总量却包含它们。

## Decision

同时从 app-server 事件流和 rollout 恢复压缩事实。`item/started` / `item/completed` 给出真实起止时间；rollout 的 `token_usage_record`、`compacted` 和完成条目给出用量、摘要与最终时间。所有计费桶均为 0、但 `total_tokens` 为正的 checkpoint 只表示压缩后的上下文大小，不表示用量，也不把压缩前读数覆盖为 0。

自动压缩另写一个 usage-host step，让宿主标准 `tokenUsage` 投影能够计入。`local-agent/compaction` 事实带可选的 `mirror: { turn, step }` 链接。执行读取不把该链接 step 重复计入普通调用，Context Lens 也只折叠一条压缩请求。手动压缩复用同一套 rollout 回读，但不额外创建轮次。

`imageView` 映射为真实的工具回执。其他有用量但没有可映射块条目的调用仍写一条空内容的 usage-host 消息，不再丢掉调用。房间把普通调用与压缩调用分行展示，并在 CLI 总量对账时合并计算。Context Lens 保留 `source: auto/manual`，没有真实起止时间的零间隔显示为时长未记录，而不是 0.0s。

## Alternatives considered

**用 `source.kind = 'cli-compaction'` 标记压缩。** 否决：宿主的 assistant source 只允许 `model`。可选的镜像链接不需要修改宿主 schema。

**只在 `local-agent/compaction` 上记录用量。** 否决：宿主卡片仍会少算。标准 usage-host 消息本来就是被接受的事件形态，镜像链接负责避免重复计数。

**把最后一条 token 通知当作压缩用量。** 否决：它可能是特殊的零计费 checkpoint。必须取压缩区间内最后一条有效 usage 记录。

**把所有未识别条目都视为不可见。** 否决：`view_image` 等可见工具获得回执；未来的未知条目也保留用量，但不虚构内容。

## Consequences

Codex 自动压缩现在能显示真实耗时、用量、摘要、压缩前后上下文大小和自动来源。房间不再把已记录的压缩误报为用量缺口，宿主卡片也能计入没有可见输出的调用。

多次执行的 Agent 视图改版仍保持暂缓：没有新增执行归组或参与者界面。

## Testing

Codex 套件回放 0.172 形态的自动压缩：80,983 ms、176,218 非缓存输入 token、2,951 输出 token、摘要、压缩前后大小和链接的 usage-host step。其他用例覆盖手动压缩、无映射条目和 `ImageView`。

local-agent 套件覆盖镜像链接去重；Context Lens 覆盖一条而非两条带用量请求，并保留自动来源。房间覆盖压缩分行与总量对账。所有受影响包的测试和分包构建均通过。
