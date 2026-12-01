# Agent Note: 常驻 compaction 记录与 Codex 模型目录

Status: implemented

[English](2026-12-01-live-compaction-and-codex-directory.md) | 中文

## Problem

Codex 和 Kimi provider 的四个常驻 compaction 写入点仍按旧事件名 `local-agent/compaction` 追加记录。0.2.3 宿主因此拒绝整份成员日志，导致 Context Lens 丢失该成员的请求，即使父房间和其他请求仍然完好。

Codex 模型目录还有两个独立故障。0.163 原生注册表不包含当前选中的 `gpt-6.2-sol`；`/v1/models` 的临时 HTTP 502 又会丢弃全部原生推理强度元数据。选择器因此只显示模型，不显示它实际支持的强度选项。

## Decision

自动与手动 compaction 统一使用 `appendLocalAgentEvent()`。磁盘记录为 `plugin:local-agent/compaction`，并带 `ignorable: true`；内存中的业务事件名仍为 `local-agent/compaction`。Context Lens 不删减任何能力。

端点发生服务器错误（HTTP 5xx）时，保留原生模型元数据并明确提示目录不完整，不再把强度选项一并清空。鉴权失败仍按原有拒绝语义处理。

生产使用 `$DSH_HOME/toolchains/codex-0.172.0` 中的 Codex CLI 0.172.0，并把它放在继承的 `PATH` 前面。全局 CLI 和其他账号的模型缓存都不改动。真实 0.172 探测返回 `gpt-6.2-sol` 的 low、medium、high、xhigh、max、ultra 六档选项。旧 CLI 仍可执行，但目录可能不完整。

首次迁移后新增的一笔旧格式 compaction 记录，只在停机并核对哈希后离线转换。迁移前的原件和其他所有事件保持不变。

## Alternatives considered

**为了界面兼容继续写旧事件名。** 否决：官方读取器会拒绝整份日志，兼容只能保留在业务读取的还原层。

**复用其他账号较新的模型缓存。** 否决：每个作用域的端点与凭据决定自己的元数据，别处出现的模型 ID 不能证明它拥有相同的强度选项。

**升级全局 Codex CLI。** 否决，以限制影响范围。`$DSH_HOME` 下固定版本的工具链只在本地生效且可回退。

## Consequences

新的 compaction 不再导致成员日志不可读。首次迁移后受影响的一个成员需要单文件离线修复，其他独立不受支持的历史保持原样。

HTTP 5xx 仍明确提示目录不完整，但不再隐藏有效的强度元数据。只有 3080 的启动环境选择 0.172.0 工具链；回退时恢复原来的命令。

## Testing

Codex 与 Kimi 测试覆盖自动、手动 compaction、物理 `plugin:` 前缀与 `ignorable`，以及不变的业务读取词汇。模型目录测试覆盖 HTTP 500 时保留原生元数据。

真实宿主检查使用当前作用域的端点和 Codex 0.172.0：`model/list` 返回全部六档强度，`load()` 在 `/v1/models` 返回 502 时仍保留这些选项。迁移后的成员日志通过官方读取器验收，并重建出 165 次请求。生产切换前重新核对源文件哈希，再替换这一份文件。
