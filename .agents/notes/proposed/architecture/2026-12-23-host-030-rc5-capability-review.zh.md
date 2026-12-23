# Agent Note: 宿主 0.3.0-rc.5 能力盘点

Status: proposed

[English](2026-12-23-host-030-rc5-capability-review.md) | 中文

## Problem

npm 的 `next` 指向 `0.3.0-rc.5`（`42235f1263a2`），`latest` 指向 `0.3.0-rc.4`；社区基线仍钉在 rc.2（`3c8592f5417a`）。rc.2 到 rc.5 的增量默认开启 Computer Use 及其技能，增加宿主强制执行的阻塞提问期限和应用预览覆盖层，收窄内置 Chat 预设，并改变 shell 执行与展示的边界情况。新盘点必须覆盖较晚加入的 Personal Workbench，也不能把这些新增能力当作外部成员协作、持久历史或轮次取消的替代实现。

## Proposal

按精确的 `dsh-v0.3.0-rc.2..dsh-v0.3.0-rc.5` 源码增量，对照全部 50 个社区包和接缝台账逐项复核。依赖与验证基线独立落地，产品接入分批实施。四类去向如下。

### 与官方能力结合

| 官方能力 | 社区消费方 | 接合方式与保留边界 |
|---|---|---|
| 默认 Computer Use、`computer-use` 技能、应用授权与 `cuaAccess.sessionApps` | `personal-workbench`、`capability-catalog`、`local-agent`、`room` | 通过现有目录与活动界面发现、展示官方工具、技能和逐会话应用活动。保留逐成员显式授权与受限工作区。宿主默认开启不等于授权外部 CLI 或 Room 参与者。 |
| `ctx.appCastOverlays` 与 `app-cast.overlay` | `lab`、`eval`、`gamedev-suite`、`dev-suite` | 在官方桌面预览上叠加带 key 的标注，作为实验与验收证据。复用官方截屏和订阅生命周期，不另建视频通道，也不把这个桌面专用接缝当作任意网页标注能力。 |
| `userQuestions.ask({ timeoutMs })`、`watchTimeout` 与 `holdTimeout` | 普通 root Agent 工具与确认流程 | 新的限时人工决策可采用宿主到期机制，仅限 owner 观察，并通过明确操作 hold。Room 不能迁移：官方仍拒绝非 live / delegated 调用方，而 Room 自有 30 分钟 CLI 等待、跨重启补答和房间作用域卡片。 |
| `tool-registry-native.allow` 与 `working-directory-context.required: false` | 模式包与未来 preset 声明 | 需要时采用执行层工具准入和独立作用域的提示可见性。当前社区 patch 没有可由它们替换的自建 native root 过滤器或工作目录隐藏逻辑。 |
| 执行期可选的 shell 描述与无退出状态的转后台结果 | `taskpilot`、`file-preview`、`context-lens` | 保留持久 shell 写入采集和基于 ACK 的任务跟踪，不从转后台的前台结果推断退出状态。TaskPilot 已覆盖无描述与转后台 ACK；社区没有需要迁移的官方终端卡片解析器副本。 |

### 之前受阻、现在可以开始

1. **外部成员桌面自动化。** 为 Claude Code、Codex、Kimi、DSH 启动 CUA-MCP provider 探针。先证明协议启动、工具发现、同意、取消、工作区限制和一个受支持平台上的真实操作，再开放逐成员显式选择。宿主默认开启并不代表这项工作已经完成。
2. **桌面证据标注。** 原型化一个 lab/eval 覆盖层，在官方应用预览上标出目标与结果。持久实验账本和证据文件仍由原插件所有，覆盖层只负责展示。
3. **有期限的 root Agent 确认。** 以普通 live root Agent 运行的新社区工具可采用宿主提问期限，替代本地计时器。Room 在调用方和补答需求获得官方等价能力前，保留独立成员提问实现。
4. **此前已解锁的增量。** 远程 SSH 实验、IM 薄通道与 Office 导入仍是上一 RC 盘点中的独立工作，不是 RC.5 新能力，也不是兼容前置。

### 切换到官方接口

- 将 CLI、Web frontend 在内的 444 个公开 DSH 包全部钉到 `0.3.0-rc.5`。Cordis、Loader、Include、Group、Cosmokit、Schemastery 分别升到 `4.2.1`、`1.2.1`、`1.10.1`、`3.20.1`。CI、发布工作流、根开发依赖与 release-age 例外同步更新。
- Quote 的可选 SideChat peer 保持 `>=0.3.0-rc.2 <0.4.0-0`，每条宿主线的 lockfile 分别解析到与其 Agent、Session 相同的 SideChat 版本。RC.5 是主基线，RC.4 做一次独立兼容复验，RC.3 不做专项认证。所有有证据的 `minHost` 不动，验收后只推进 `verifiedHost`。Mobile 与 Collaboration 继续受真机和多宿主实体验收约束。
- 部署验收显式复核 `ui-cua.enabled`、provider `offerSkill` 与 `approvalTimeoutMs`。RC.5 默认开启前两项，可见审批默认 30 秒；没有 `ui-cua` 的组合会有意无限等待，避免看不见的请求自动到期。
- native 工具准入与可选工作目录上下文供新声明使用，不重写仍有效的 preset。Personal Workbench 的提示压缩需对照官方技能复验，同时保留其独立的按需 CUA API 方法目录。

### 退役代码，而不是按名称相似退役整包

没有官方 RC.5 能力能在行为、持久化、授权和生命周期所有权上等价替代某个完整社区包。保留 `personal-workbench`、`room`、`local-agent-dsh-headless`、`taskpilot`、`mobile`、`client-message-tools`、`file-preview`、`capture`、`capability-catalog`、`worktrees`、`context-lens`、`local-files` 与 `ankh-guard`。

Personal Workbench 日后可在证明每次 CUA 调用前都加载官方技能后删除重复安全文案；其压缩提示仍持有该技能未包含的按需 CUA API 签名目录。Room 补答卡、SDK serve/interrupt、持久文件历史、渲染抓取、任务轨迹、移动展示和守卫证据仍归社区所有。

S2、S5、S7、S8、S10、S12–S15、S17、S19–S27 保持开放。本轮只给新超时端点增加 owner-only 分类，没有共享 CLI 执行授权；也没有活动归并、SDK wire interrupt、公开 Zstandard 或 preset projection 运行时入口、按调用选择原始 HTTP 的能力或工具来源 schema。没有接缝满足退役条件。

### 交付顺序

1. 建立精确 RC.5 宿主构建，补齐依赖钉版，完成社区干净构建、测试与产物门禁。
2. 复验 Quote/SideChat 与开启 CUA 的浏览器组合，再只推进有证据的兼容标注。
3. 分别实施一个小范围 CUA-MCP provider 探针和一个 lab/eval 覆盖层，各自完成安全与生命周期验收。
4. 仅在真实调用语义匹配的 owner 包增量中采用宿主提问期限和 native 工具准入。
5. 只有在行为和数据所有权对等后考虑代码退役；本盘点不附带部署或发布。

## Alternatives considered

**因为 `latest` 是 RC.4 而继续留在 RC.2。** 否决：本次要适配的新 RC 已发布到 `next`，精确 Git 标签存在，并能独立完整构建。基线钉精确标签，不追踪移动的 dist-tag。

**在所有社区组合里全局关闭 Computer Use。** 否决：是否开启属于部署安全决策。社区代码应显式管理授权并测试新默认值，不能暗中覆盖宿主产品策略。

**把 Room 提问迁到宿主超时接口。** 否决：官方调用方限制和跨重启补答缺失不满足 Room 的外部 CLI 与房间作用域交互模型。

**因官方技能默认开启而删除 Personal Workbench 桌面指南。** 否决：技能负责安全与同意规则，Workbench 的按需指南承载 CUA API 方法目录。只有重复文案是退役候选。

**在兼容基线里同时实现全部接入。** 否决：桌面授权、屏幕覆盖层和产品 UI 变化需要独立验收。基线只包含依赖、报告、文档与验证改动。

## Acceptance criteria

- 精确 RC.5 宿主完成全部构建门禁，社区锁文件不含 RC.2 或旧 Cordis 解析，社区干净构建与测试通过。
- 每个推进 `verifiedHost` 的包都有同步的 package.json 和中英文 Compatibility 文案；Mobile 与 Collaboration 在真实验收前继续明确标为未验证。
- Quote 在各自同版本宿主闭包中分别与 RC.5、RC.4 SideChat 协同工作；开启 CUA 的组合证明新默认、技能、审批与销毁行为，且外部成员没有环境式授权。
- 覆盖层使用公开 keyed service/slot 并验证 disposer；外部桌面探针在启用前证明同意、取消、限制与真实操作。
- 没有具名对等证据就不删除包或回退路径，接缝台账明确记录现有缺口仍然开放。

## Risks

默认 Computer Use 扩大模型可见的桌面能力，并可能遮蔽同名用户技能。可见的 30 秒审批期限会拒绝无人处理的请求，而断开观察不会暂停计时。应用覆盖层可能暴露敏感窗口内容，必须遵循截屏生命周期。混用 latest/next 或只钉部分依赖，会让验收运行时与评审目标不一致。
