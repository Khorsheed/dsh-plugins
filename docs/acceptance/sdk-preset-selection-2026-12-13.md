# 官方 SDK 预设、社区 Quote 与官方 SideChat 验收 — 2026-12-14

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-alpha1-waves` · 宿主：`0.3.0-alpha.1`（`741a7ae1a55f`）

## 环境与入口

- 社区 Quote + 官方 SideChat 浏览器实例：`http://127.0.0.1:53075`，隔离 DSH_HOME 与工作区，未连接真实模型。令牌不写入本文。
- 官方 `@deepseek-ai/dsh-client-ui-sidechat` 通过自身 `cordis.patch.yml` 加入测试 profile；Quote 由当前源码构建并打包安装，不是旧构建或 link 到未验证源码。
- SDK 使用独立的本地模型 fixture 和独立 DSH_HOME，真实启动官方 `sdk-preset` 进程，不调用真实模型服务。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| 官方预设首轮 | 通过官方 SDK 创建指定会话，实际组合所选预设 | 通过 | `sdkPreset: 'ptc'` 启动官方 profile，第一次模型请求的工具列表恰为 `run_code`，返回 `first preset answer` |
| 官方会话续接 | 新进程恢复同一个会话 id，保留已有上下文 | 通过 | 第二个真实 SDK 进程恢复 `official-preset-session`，返回 `resumed preset answer`；第二次模型请求包含第一轮回复及第二轮提示 |
| 生命周期与回退 | 取消时关闭运行时，自定义 transport 不被静默忽略，默认驱动不变 | 通过 | SDK 创建/恢复/取消单元测试；Local Agent 653、DSH provider 275、headless 63 项测试通过 |
| 密钥边界 | 官方启动 patch 不含 API Key | 通过 | 检查生成 patch 含 `default: ptc` 且不含 fixture 密钥；API Key 仅在显式环境中 |
| 社区竖向菜单 | 会话内使用我们的样式，不能同时出现官方胶囊 | 通过 | 真实鼠标划选固定助手回复，竖向菜单依次显示“引用到当前会话 / 引用到侧边对话 / 复制”，尺寸 150×110；`data-selection-action-bar` 数量为 0 |
| 社区当前会话引用 | 引用标签和出处由社区格式负责 | 通过 | 点击“引用到当前会话”后，主会话实际出现 `引用「dsh-web-e2e-ws-VDzKy3」` 标签，不再使用官方引用格式替代 |
| 官方侧聊中的社区引用 | 我们的菜单创建官方子会话，并把我们的引用写入其输入框 | 通过 | 点击“引用到侧边对话”后，官方右侧栏打开，子会话出现同一个社区标签；点开标签可核对完整选中文字，未自动发送 |
| 官方能力探测与生命周期 | 完整能力才显示侧聊，加载顺序、失败和释放不能产生假入口 | 通过 | 112 项 Quote 测试覆盖 keyed 优先级、Remote/Session/Sidebar/tab 探测、fork/list/retain/open 时序、拒绝与 AbortController |
| 侧聊回复回主会话 | 官方侧聊回复可引用回主会话 | 通过 | `/quote-demo` 在侧聊中生成固定回复，点击“引用到主对话”后主会话 composer 实际出现该回复 |
| 任意文本 | 聊天外使用同一社区菜单和复制，出处逻辑保持 | 通过 | 真实划选 `Quote fixture ready`，菜单同样包含当前会话、侧边对话和复制；剪贴板逐字一致；文件/文章出处载荷由组件测试覆盖 |
| 构建与分发 | 受影响包构建、测试与 tarball 校验 | 通过 | Local Agent、DSH provider、headless、Quote 构建；相应包测试；Quote 清理旧 `lib/` 后重建，无 typert 或旧 Remote 残留；浏览器实例从打包产物安装 |

## 已知限制与退役边界

- 浏览器固定消息按 alpha.1 要求包含 `surfaceOp: 'append'` 与 `stream: []`。侧聊中的固定助手回复由 `/quote-demo` 直接写入，用于验证引用回主会话；没有调用真实模型生成答案，也不把 fixture 当作一次真实模型问答。
- 官方 SideChat 在主会话最新事件处分叉。官方 `/side` 和“引用到主对话”保持官方行为；本包负责自己的选区菜单及它写入子会话的初始引用。文件/文章的出处已由组件测试验证，但尚未在真实 Reader/File Preview 面板中做同等浏览器验收。
- 社区独立 SideChat 与旧 `quote.addRef` / `openWith` 桥接保持退役，不维护新旧两套会话存储。社区 Quote 安装时通过公开优先级遮蔽重复官方 Quote，卸载即恢复；不再有官方横向 Copy 组件及其 CSS。
- `sdkPreset` 是显式新路径，默认仍用原生 headless/live。官方协议不支持按调用换预设或独立 prompt 取消；新路径不支持成员消息桥、账号登录透传、自定义 headless 启动参数和 Messages 搜索，这些继续使用原实现，不能据此退役 serve/interrupt。
- Message Tools 的原位编辑、模型选择、恢复与撤回保留。未部署 3080、发布 npm 或升级基线。
