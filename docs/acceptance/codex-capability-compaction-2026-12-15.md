# Codex 压缩与模型能力修复验收 — 2026-12-15

验收人：Kimi（自动操作）· 分支：`fix/codex-capability-compaction-usage` · 提交：`bd1a978f7`、`e87ff4771`、`b8792306e`

## 范围

- Codex 自动与手动压缩：恢复真实耗时、usage、摘要和压缩前后上下文大小，并区分普通 usage 与压缩后 checkpoint。
- `ImageView` 与无映射条目的 usage-host 记录、执行读取与 Context Lens 去重、房间与宿主投影对账。
- 统一模型能力来源，增加显式官方 Codex 缓存补充；执行端点、配置模型与别名保持原有身份和优先级。
- Agent 多次执行视图的交互改版不在本次范围内，仍保持暂缓。

## 验证结果

| 项 | 结果 | 证据 |
|---|---|---|
| Codex 测试 | 通过 | 289 项通过，覆盖自动压缩的 80,983ms、176,218 非缓存输入 token、2,951 输出 token、摘要、前后大小、镜像链接、`ImageView` 和无映射条目 |
| local-agent 测试 | 通过 | 657 项通过，含镜像链接去重、空内容 usage-host 消息和能力合并规则 |
| Context Lens 测试 | 通过 | 394 项通过、2 个既有跳过；压缩只形成一条请求并保留自动来源 |
| room 测试 | 通过 | 801 项通过；压缩调用单独展示并参与 CLI 总量对账 |
| Claude Code / Kimi 测试 | 通过 | Claude Code 301 项、Kimi 416 项；能力来源词汇保持向后兼容 |
| 分包构建 | 通过 | local-agent、local-agent-codex、context-lens、room、local-agent-claude-code、local-agent-kimi 的 scoped build 均完成 |
| 6.3 端到端目录 | 通过 | 当前中继与 Codex 0.172 下，显式官方缓存为配置中的 `gpt-6.3-astra` 补出七档强度，默认 `medium`，来源标为 `official-cache` |
| `persistent` 实跑 | 通过 | 0.172 经 openproxy 执行返回 `OK`，rollout 的 `turn_context` 与 `thread_settings_applied` 均记录 `persistent` |
| 变更范围门禁 | 通过 | `CI=1 pnpm gate` 的 17 步全部通过：静态检查、脚本测试 412 项通过及 2 项既有跳过、12 个受影响包及依赖方的构建与测试、打包验证；本次为按变更范围筛选的 gate，push 前仍需按仓库流程运行 `pnpm gate --all` |

## 未覆盖项

- 尚未合并回 main、部署 3080 或在生产浏览器中切换能力来源。
- 官方缓存为显式 opt-in；未选择该来源时，当前端点与 0.172 原生目录仍不能凭空提供 6.3 强度。
- 其余六档有官方元数据，但未逐个发起真实模型请求；本次实际执行验证的是 `persistent`。
