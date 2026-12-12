# 官方 SDK 预设与消息选区验收 — 2026-12-13

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-alpha1-waves` · 宿主：`0.3.0-alpha.1`（`741a7ae1a55f`）

## 环境与入口

- Quote 浏览器实例：`http://127.0.0.1:60481`，隔离 DSH_HOME 与工作区，未连接真实模型。令牌不写入本文。
- SDK 使用独立的本地模型 fixture 和独立 DSH_HOME，真实启动官方 `sdk-preset` 进程，不调用真实模型服务。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| 官方预设首轮 | 通过官方 SDK 创建指定会话，实际组合所选预设 | 通过 | `sdkPreset: 'ptc'` 启动官方 profile，第一次模型请求的工具列表恰为 `run_code`，返回 `first preset answer` |
| 官方会话续接 | 新进程恢复同一个会话 id，保留已有上下文 | 通过 | 第二个真实 SDK 进程恢复 `official-preset-session`，返回 `resumed preset answer`；第二次模型请求包含第一轮回复及第二轮提示 |
| 生命周期与回退 | 取消时关闭运行时，自定义 transport 不被静默忽略，默认驱动不变 | 通过 | SDK 创建/恢复/取消单元测试；Local Agent 653、DSH provider 275、headless 63 项测试通过 |
| 密钥边界 | 官方启动 patch 不含 API Key | 通过 | 检查生成 patch 含 `default: ptc` 且不含 fixture 密钥；API Key 仅在显式环境中 |
| 会话内原生引用 | 保留官方入口，不再用空 Slot 隐藏它 | 通过 | 真实浏览器选中固定助手回复，出现官方“引用文本”和社区“复制”，没有社区“引用到当前会话”的重复菜单 |
| 原生插入 | 官方 Quote 将选中文本放入输入框 | 通过 | 点击“引用文本”后，composer 中实际出现固定回复文本 |
| 官方扩展动作 | 侧边对话与复制走官方 selection action owner，卸载可移除 | 通过 | 113 项 Quote 测试覆盖两种注册顺序、失效选区、复制/侧边投递、释放与旧宿主回退 |
| 任意文本 | 聊天外仍保留公式、出处、chip 和第三方动作 | 通过（组件级） | 选区分类、菜单、公式与插入测试保留并通过；没有从 DOM 猜测文件或行号 |
| 构建与分发 | 受影响包构建、测试与 tarball 校验 | 通过 | Local Agent、DSH provider、headless、Quote 构建；相应包测试；`pack-all-dist --only local-agent,local-agent-dsh,local-agent-dsh-headless,quote` |

## 已知限制与退役边界

- 浏览器固定消息按 alpha.1 要求包含 `surfaceOp: 'append'` 与 `stream: []`。聊天外菜单已有组件回归证据，但仍建议用户在实例中手动选一个普通页面文本复核视觉位置；不宣称此部分已完成同等浏览器验收。
- `sdkPreset` 是显式新路径，默认仍用原生 headless/live。官方协议不支持按调用换预设或独立 prompt 取消；新路径不支持成员消息桥、账号登录透传、自定义 headless 启动参数和 Messages 搜索，这些继续使用原实现，不能据此退役 serve/interrupt。
- Quote 只收敛会话内重复选区和插入口，不删除聊天外任意选区。Message Tools 的原位编辑、模型选择、恢复与撤回保留。
- 未部署 3080、发布 npm 或升级基线。
