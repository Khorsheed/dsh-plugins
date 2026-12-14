# Agent Note: 宿主 0.3.0-rc.2 适配

Status: implemented

[English](2026-12-14-host-030-rc2-adaptation.md) | 中文

## Problem

alpha.1 兼容基线无法证明 RC.2 运行时。新的 SDK 依赖拉入完整 `dsh` 安装和旧 override 未覆盖的可选 bundle，导致 alpha.1 代码、RC.2 类型与已退役 `cua-bundle` 并存。RC 还把 Cordis 家族切到正式版、删除 rewind，并新增活动条目操作槽。兼容报告又错误地把 alpha 排在 RC 之后，使 `ahead` 结论失真。

## Decision

固定精确的 `dsh-v0.3.0-rc.2` 标签（`3c8592f5417a`），按宿主全部公开包生成 override 与 release-age 例外清单：442 个库包加 CLI 和 Web 前端，共 444 项。Cordis、Loader、Include、Group、Cosmokit、Schemastery 从 alpha.4 切到 `4.2.0`、`1.2.0`、`1.10.0`、`3.20.0`。`@opentelemetry/api` 与宿主同为 `1.9.1`，避免 OTel 2.11 SDK 旁出现第二个 API 实例。

CI 与发布工作流使用同一宿主标签。Quote 的可选 SideChat peer 精确前进到 rc.2，因为该官方包要求同版本 Agent 和 Session peer。社区宽 peer 范围与有证据的 `minHost` 下限保持不变。

兼容报告改为 stable > RC > alpha，并用真实 manifest 夹具证明 alpha 下限落后于后续 RC。已有 `verifiedHost` 的 47 个包全部前进到 rc.2，双语 Compatibility 文案同步。Bundle-local-agent、DSH provider 和 headless 补齐此前缺失的验证句。Mobile 与 Collaboration 在真机和实时多宿主验收前继续不写 `verifiedHost`。

兼容基线不包含新产品接合或整包退役。[RC.2 能力盘点](../../proposed/architecture/2026-12-14-host-030-rc2-capability-review.md)分别记录活动操作、CUA-MCP、远程 SSH、IM、Office、局部退役与全部未关闭接缝。社区源码没有 rewind 或旧 CUA bundle 引用；旧部署 profile 仍需执行官方 CUA 迁移检查。

## Alternatives considered

**只更新原有 override 子集。** 否决：完整 `dsh` 依赖和可选 bundle 会留在 alpha.1，包括已退役 CUA bundle。宿主所有公开包必须一起前进。

**把所有包的 `minHost` 提到 RC.2。** 否决：RC 差异没有推翻现有最低版本证据。`verifiedHost` 记录本次验收；Mobile 与 Collaboration 仍缺真实验收。

**把 CUA-MCP、活动操作、IM 和远程实验混入本波。** 否决：桌面授权、远程凭据和新产品行为需要独立验收。基线只含依赖、报告、文档和验证变更。

**接受 semver 选出的最新 OTel API。** 否决：OTel 2.11 的多个包要求低于 1.10 的 API，因此跟宿主统一使用 1.9.1，而不是同时携带 1.9.1 与 1.10.0。

## Consequences

锁文件不含 alpha.1、Cordis-alpha.4、rewind 或旧 CUA bundle 解析。兼容报告显示 47 个 `current`，只有 Mobile 和 Collaboration 因具名验收原因保持 `behind`。没有 `minHost` 变化或整包退役。

444 项固定清单按宿主标签生成，而不是继续维护不完整的先手清单。后续宿主升级必须重新生成，否则新增传递依赖会再次形成混合运行时。本次不部署生产、不发布 npm、不同步镜像、不推送分支。

Basic 镜像检查仍因既有源码、测试和截图差异失败。已知的 `use-sync-external-store` React peer 警告保留；OTel peer 错配已消除。

## Testing

- 精确 RC.2 宿主通过全部 11 个构建 gate。社区工作区在该宿主上完成递归构建和完整包测试，旧版本解析为 0。
- 脚本测试通过 424 项，另有 2 个既有跳过。43 个自挂载包 tarball 全部通过 `pack-all-dist` 校验。
- 插件独立性、包地图、工作流引用、构建脚本声明、全仓卫生、Agent Note 格式／分类及全部双语配对通过。
- 真实 CUA-MCP stdio `initialize` 与 `tools/list` 返回 `cua_get_api_reference`、`cua_run_code`、`cua_reset`，未执行桌面动作。
- 真实 Chromium 使用打包安装的 Quote、官方 SideChat 和固定 mock 回复，验证社区选区菜单、带出处侧聊草稿及引用回主会话，未出现重复官方选区胶囊。证据见[浏览器与 CUA 验收](../../../docs/acceptance/host-030-rc2-browser-cua-2026-12-14.md)。
