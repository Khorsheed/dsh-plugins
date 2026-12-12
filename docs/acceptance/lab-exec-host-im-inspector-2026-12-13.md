# Lab exec-host、IM、Office 与 Inspector 验收 — 2026-12-13

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-alpha1-waves` · 宿主：`0.3.0-alpha.1`（`741a7ae1a55f`）

## 实例

- Lab：`http://127.0.0.1:50138`，本机官方 exec-host daemon，无 Docker 或外部 SSH。
- IM / Inspector / Office：`http://127.0.0.1:50132`，官方 IM bundle 与 Inspector profile，未配置机器人，未建立外部 IM 连接。令牌不写入本文。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| 受管执行 | 不依赖 Docker，调用官方执行主机 | 通过 | `verify('remote-only', …)` 返回 `remote material\n`，stdout 原样保留换行；`host.handle/platform/cwd` 来自真实 daemon |
| Node / ripgrep | 使用官方受管 Node 和已安装 ripgrep | 通过 | 实际执行返回 `ripgrep: true`，无自建下载器 |
| 材料与结果复制 | 材料上传、结果上传/下载走官方 copy | 通过 | 上传后 Node 读取材料，下载后的文件内容与原文件逐字一致 |
| 取消 | 取消结束受管命令并记录事实 | 通过 | 长命令超时后返回 `exitCode: -1, timedOut: true`，无成功或完成伪造 |
| 沙箱 | 无可用 runner 时不偷偷放开执行 | 通过（拒绝证据） | macOS 上 `workspace-write` 返回 `SANDBOX_UNAVAILABLE`；仅隔离 fixture 中显式用 `danger-full-access` 验证其余链路 |
| 不伪造环境 | exec-host 不改变 Docker 隔离与指纹 | 通过 | 原 Docker provider 与指纹不变，新增 `verify.host` 为独立验证入口；远端结果只报告真实主机证据 |
| IM | 官方 Bots 页面、生命周期与历史接口可组合 | 通过（本地） | 页面显示「还没有机器人」，未创建外部连接；宿主 IM 与 connector 聚焦测试通过 |
| Inspector | 官方 NodeJS 诊断入口可用 | 通过（有限） | Ctrl/Cmd+Shift+. 打开面板，DevTools iframe 加载并显示 Host/stall 信息 |
| Office | 官方 Office 技能目录存在 | 通过 | `await skills.snapshot()` 包含 `office`；未把规范化文档模型换成通用预览 |
| Lab 回归 | 默认 Docker 行为不变、打包依赖完整 | 通过 | 150 项 Lab 测试通过；`zod` 已列入 `dsh.runtimeDependencies`；`pack-all-dist --only lab` 通过 |

## 明确限制与退役建议

- **Docker 不退役**：它是隔离单元与环境指纹的所有者；`verify.host` 仅用于显式远端验证，不是 Docker 替代品。
- **SSH 尚未实测**：官方 provider 可部署，但本波没有外部主机、凭据或 SSH bootstrap 证据，不标记为已验证。
- **IM 不做强制迁移**：Room 的策略、成员归属与资源授权保留；官方 IM 生命周期、历史、回执与 adapter 是可选基础设施，不替换这些领域规则。真实 Feishu/Lark/QQ 未验收。
- **Office 保留规范化文档模型**：这里只验证技能目录，不代表文档转换、重算或 LibreOffice 全链路验收。
- **Inspector 仅作诊断证据**：DevTools 对未实现的 Chrome 域返回 `Method not found`，部分 `file://` source map 被 CSP 拒绝。未宣称完整 Chrome 调试或 source map 兼容；不用它替代 Computer Use/Inspector 的领域编排。
- 未部署 3080、发布 npm 或升级基线。
