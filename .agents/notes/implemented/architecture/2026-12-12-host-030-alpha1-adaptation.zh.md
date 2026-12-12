# Agent Note: 宿主 0.3.0-alpha.1 适配

Status: implemented

[English](2026-12-12-host-030-alpha1-adaptation.md) | 中文

## Problem

宿主 0.3.0-alpha.1 删除了 SessionData 的无绑定数组构造器，把 Session 状态移到数据服务，改变 Agent 创建，重命名执行主机，增加第五个内置 preset，并移除设置页 Plugins 入口；同时带来与社区插件重叠的官方能力。仓库需要可复现的兼容基线，不能把版本号更新当成最低宿主声明，也不能按名字删除产品行为。

## Decision

钉住精确的 `dsh-v0.3.0-alpha.1` 标签（`741a7ae1a55f`），先独立完整构建宿主再改工作区。官方包解析到 `0.3.0-alpha.1`，Cordis、Loader/Include/Group、Cosmokit、Schemastery 使用 alpha.4 系列。CI 与发布工作流使用同一标签。`fs-exec-host` 替代 `fs-env`，`working-directory-context` 进入解析图。manifest 的 engine 以 `<0.4.0-0` 接受 0.3 系列，每个官方 DSH peer 范围包含 `^0.3.0-alpha.1`。最低宿主地板继续按证据保持不变。

每个直接 `ArraySessionData` 都绑定创建它的 `sessionData` 服务。Local Agent 成员创建/恢复传入 Context，file-preview 冷读显式要求该服务。测试里的 detached 和内存 Session 使用 `MemorySessionDataService`；`provideSessionStoreFixture` 幂等挂载该服务并返回既有内存 Store，因此 provider 测试不需要生产回退。每个 projection-registry 组合都先挂数据 provider，包括 `root` 接收者和直接构造。Capability Catalog 与 Canvas Novel 声明测试专用 persisted provider 依赖。

为 Capability Catalog 增加内置 `chat` preset 的官方中英文显示文案，让五个内置 preset 都走共享显示折叠。Basic 的账号通知浏览器测试从已移除的设置页 Plugins 按钮改到侧栏「全局面板 → 插件」导航。这些是窄范围 API 适配，不是产品迁移。

四类能力去向另记在[能力盘点](../../proposed/architecture/2026-12-12-host-030-alpha1-capability-review.md)：结合官方能力、启动解锁工作、迁移接口、按 parity 退役代码。本波没有整包退役。Mobile 保留呈现、隧道和原生桥，准备替换自制二维码/设备处理；实验 rewind 不替代 message-tools 的行内编辑/恢复；SDK-preset 不取消家族的取消驱动；宿主二元 `AgentStatus` 不会变成 awaiting-input。

47 个原本声明 `verifiedHost` 的包推进到 0.3.0-alpha.1，并更新双语 README 与生成的包地图。Mobile 与 Collaboration 不补该字段：尽管仓内测试通过，真机和实时多宿主验收尚未完成。`minHost` 与最新验证版本继续分离。

### 能力边界

Mobile 可采用一次性 QR 配对、逐设备撤销、在线状态和 `settings.remoteConnection.extensions`，替代自制连接设置与可复用进程 token 二维码。TaskPilot、Local Agent、Room 可通过 `sessionPanelActivities` 发布工作，不删除外部运行所有权或列表租约。lab/eval 可用托管 bootstrap、沙箱和文件复制启动 `exec-host` SSH 探针。`local-agent-dsh` 可用 `sdk-preset` 验证一次性/续接，serve 与中断仍必需。quote/reader 与官方侧聊只做可选结合，因为该实验插件默认不安装。Connectors、Forge、Computer Use、Inspector 与源码行导航是增量结合，不是整包替代。

S8、S10、S12、S13、S14、S15、S17、S19、S20、S21、S22、S23、S25、S26 保持开放。仍没有独立公开的 Zstandard 运行时导出、preset Session projection 导出、SDK prompt 取消、恢复助手 surface 投影、工具来源 schema、插件事件转发、preset guide 声明、公开 turn 滚动服务、按调用选择原始 HTTP 或标准工具执行区间。接缝台账记录这些结论与部分解锁。

## Alternatives considered

**只更新 lockfile 和验证标签。** 否决：SessionData 直接构造、provider 挂载顺序、preset 文案 key 与 Plugins 导航都在运行时变化，必须通过干净构建和真实组合找全。

**按官方同名能力退役整包。** 否决：官方 rewind、sidechat、Connectors、Computer Use 与远程执行不覆盖社区的持久化、编辑、授权、传输或工作流。部分退役等待包级 parity。

**本波完成所有官方结合项。** 否决：认证、远程执行、SDK preset 与 UI 替换有独立安全和行为验收。兼容基线不切换这些产品，也不切 3080 生产。

**把测试失败当宿主缺陷或加空值回退。** 否决：MCP 失败来自测试组合缺 `sessionData`，Codex 失败来自测试 doubles 缺同一 provider，Basic 失败来自已移除的设置入口。修复使用官方生命周期与当前导航，不做静默降级。

## Consequences

精确 alpha.1 宿主完整构建的 11 个 gate 全部通过。社区工作区递归构建和完整测试命令均以零退出码完成。43 个自挂载包的 tarball 全部验证，含生成 Remote 类型与客户端注册头。Capability Catalog 320 项、Local Agent 645 项、Codex 284 项、Claude Code 301 项、Kimi 416 项、DSH 272 项、Canvas Novel 344 项、File Preview 241 项及一个既有跳过均通过，Basic 的真实浏览器账号通知场景通过。共享脚本测试 420 项通过、5 项跳过。hygiene、插件独立性、集合、发布组、工作流、构建脚本声明、包地图、安装说明地板、Agent Note 格式/分类和全部 1,034 个双语配对通过。

不宣称生产部署、npm 发布、真机配对、远程 SSH 实验、IM/Office/Computer Use 增量或产品路径退役。Mobile 与 Collaboration 按真机和实时联邦验收进度保留无 `verifiedHost` 状态。Basic 镜像检查仍红于既有源码/测试差异，未做镜像同步或推送。`pnpm peers check` 仍报告既有的 `use-sync-external-store@1.2.0` 声明 React ≤18 而安装 React 19，这不是新的 alpha 回归。
