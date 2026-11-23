# Agent Note: 显式 Messages 搜索与仅限请求的观测

Status: implemented

[English](2026-11-23-explicit-messages-search.md) | 中文

## Problem

宿主 0.2.2-rc.5 提供 DeepSeek Messages 搜索，但兼容适配期间，委派的 dsh profile 有意保留 Search API。采用 Messages 需要明确、可审计的选择，而不是默认值意外变化。官方辅助请求事件还停在子 dsh 边界内，子会话转录和 Context Lens 都看不到实际发出的 Messages 请求。

## Decision

`local-agent-dsh` 新增可选 `messagesSearch` 配置，字段为 `baseURL`、`apiKeyEnv`、`model`、`maxTokens` 和 `maxUses`。缺省时保留 headless 的 Search API + 本地 HTTP 固定路线；配置后将子 profile 切到官方 `deepseek-official` Messages 搜索，本地 HTTP 抓取不变，空对象使用全部官方默认值。只写入明确提供的 provider 字段。嵌套的 schema 对象显式标记为可选，缺省行不会被物化为 `{}` 而误判为显式选择。该选项要求 rc.5，不抬高默认路径的 `minHost`。

绝不从聊天模型推导端点或凭据，官方默认 API Key／账号授权链保持不变。自定义环境变量式 `apiKeyEnv` 由父实例凭据服务解析，经既有显式环境层传给 live、exec 和容器轮子 dsh。配置不接受字面密钥。自定义密钥材料加入常驻 runtime 的内存指纹，只有引用名会持久化。

非密钥 Messages 设置只在配置时进入 `effectiveSettings`，现有条件哈希不变。修改后必须另开评测 run 和装置基线。

两条镜像传输逐字复制 `web/deepseek-search-llm-request`，live 推送与文件对账共用前缀计数。它不产生回答增量、模型请求或 usage 汇总。Context Lens 从 live、子日志和历史回填捕获同一事件，单列 Messages 搜索事实区，展示端点、API 版本、模型、上限与精确请求体。界面明确说明没有响应和 usage，绝不估算成本。

## Alternatives considered

**采用宿主自动搜索选择。**否决：委派运行和评测需要显式的装置变更，而不是兼容升级时静默换 provider。

**从聊天网关推导辅助搜索路由。**否决：官方 Messages 搜索有独立的端点和凭据语义。聊天路线可用既不能证明 Messages 端点正确，也不能证明其授权可用。

**把辅助调用当作普通模型请求，或估算 token 成本。**否决：事件只有请求，没有响应 usage。它留在请求编号、缓存和 token 汇总之外；精确成本需要上游补响应／usage 记录。

**增加字面密钥便捷字段。**否决：配置和供给出的 profile 必须无密钥。父侧凭据解析已经提供了更安全的路径。

## Consequences

未配置用户保持兼容基线。rc.5 上明确选择的用户可以替换底层搜索 provider，而 `web_search`、`web_fetch` 和委派工具不变。官方 web-search 包是用于 Session 事件类型的可选 peer；没有它的旧宿主保留默认路线，且不应配置 `messagesSearch`。

子日志和 Context Lens 现在保留请求证据，但不证明搜索成功、响应内容、精确 token 用量或生产端点可达性。这些事实继续缺省，不做推断。

## Testing

供给测试覆盖缺省、默认值、撤回、每个显式字段和非法值。启动测试覆盖自定义凭据转发、缺失凭据和指纹轮换。镜像测试覆盖 live／file 一致性、去重、无文本增量、无 usage 和 released-log 校验。Context Lens 测试覆盖真实 Session 事件、历史回填、子作用域去重和实际渲染。真实组合回归经 `Config` 解析缺省行，并检查供给出的 patch 与 `effectiveSettings`，防止 schema 物化造成静默启用。包级构建／测试与全仓验收门禁约束本批交付。

## Related

- [宿主 0.2.2-rc.4 与 rc.5 适配](../process/2026-11-22-host-022-rc5-adaptation.zh.md)
- [子代理拒答全链路保持为模型结果](../bug-fix/2026-11-23-subagent-refusal-outcomes.zh.md)
