# 官方 SDK 预设、消息选区与侧边对话验收 — 2026-12-13

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-alpha1-waves` · 宿主：`0.3.0-alpha.1`（`741a7ae1a55f`）

## 环境与入口

- Quote + 官方 SideChat 浏览器实例：`http://127.0.0.1:50414`，隔离 DSH_HOME 与工作区，未连接真实模型。令牌不写入本文。
- 官方 `@deepseek-ai/dsh-client-ui-sidechat` 通过自身 `cordis.patch.yml` 加入测试 profile；Quote 由当前源码构建并打包安装，不是旧构建或 link 到未验证源码。
- SDK 使用独立的本地模型 fixture 和独立 DSH_HOME，真实启动官方 `sdk-preset` 进程，不调用真实模型服务。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| 官方预设首轮 | 通过官方 SDK 创建指定会话，实际组合所选预设 | 通过 | `sdkPreset: 'ptc'` 启动官方 profile，第一次模型请求的工具列表恰为 `run_code`，返回 `first preset answer` |
| 官方会话续接 | 新进程恢复同一个会话 id，保留已有上下文 | 通过 | 第二个真实 SDK 进程恢复 `official-preset-session`，返回 `resumed preset answer`；第二次模型请求包含第一轮回复及第二轮提示 |
| 生命周期与回退 | 取消时关闭运行时，自定义 transport 不被静默忽略，默认驱动不变 | 通过 | SDK 创建/恢复/取消单元测试；Local Agent 653、DSH provider 275、headless 63 项测试通过 |
| 密钥边界 | 官方启动 patch 不含 API Key | 通过 | 检查生成 patch 含 `default: ptc` 且不含 fixture 密钥；API Key 仅在显式环境中 |
| 会话内原生引用 | 保留官方入口，不重复实现 | 通过 | 真实鼠标划选固定助手回复，菜单恰为官方“引用文本”、官方“侧边对话”和社区“复制”，没有旧“引用到侧边对话”入口 |
| 原生插入 | 官方 Quote 将选中文本放入输入框 | 通过 | 点击“引用文本”后，composer 中实际出现固定回复文本 |
| 官方动作与社区复制并存 | 两种注册顺序都保留官方 Quote / SideChat，卸载只撤走社区动作 | 通过 | 105 项 Quote 测试覆盖组合、释放、失效选区和旧宿主回退；聊天外真实复制与选区逐字一致 |
| 消息进入侧边对话 | 官方动作创建子会话并预填引用，不自动发送 | 通过 | 官方右侧栏打开一个“侧边对话”tab，子会话 composer 中实际出现所选文字；键盘输入追问时引用仍保留 |
| 侧聊回复回主会话 | 侧聊回复可通过官方动作引用回主会话 | 通过 | `/quote-demo` 在侧聊中生成固定回复，点击“引用到主对话”后主会话 composer 实际出现该回复；会话面板恰有一条官方侧聊记录 |
| 任意文本 | 聊天外保留社区菜单、出处、公式、chip 和第三方动作，不出现失效侧聊入口 | 通过 | 真实划选 `Quote fixture ready`，菜单只有“引用到当前会话”和“复制”，位于视口内；剪贴板逐字一致；组件测试覆盖其余能力 |
| 构建与分发 | 受影响包构建、测试与 tarball 校验 | 通过 | Local Agent、DSH provider、headless、Quote 构建；相应包测试；Quote 清理旧 `lib/` 后重建，无 typert 或旧 Remote 残留；浏览器实例从打包产物安装 |

## 已知限制与退役边界

- 浏览器固定消息按 alpha.1 要求包含 `surfaceOp: 'append'` 与 `stream: []`。侧聊中的固定助手回复由 `/quote-demo` 直接写入，用于验证引用回主会话；没有调用真实模型生成答案，也不把 fixture 当作一次真实模型问答。
- 官方 SideChat 的消息选区路径是在主会话最新事件处分叉。文件、文章等聊天外选区仍只有社区“引用到当前会话”和“复制”，本次不承诺它们可直接进入 SideChat。
- 社区独立 SideChat 已于此前退役，本次继续删除 Quote 残留的 `quote.addRef` / `openWith` 适配层，不同时维护新旧两套侧边会话。普通 Quote 的旧宿主回退保留。
- `sdkPreset` 是显式新路径，默认仍用原生 headless/live。官方协议不支持按调用换预设或独立 prompt 取消；新路径不支持成员消息桥、账号登录透传、自定义 headless 启动参数和 Messages 搜索，这些继续使用原实现，不能据此退役 serve/interrupt。
- Message Tools 的原位编辑、模型选择、恢复与撤回保留。未部署 3080、发布 npm 或升级基线。
