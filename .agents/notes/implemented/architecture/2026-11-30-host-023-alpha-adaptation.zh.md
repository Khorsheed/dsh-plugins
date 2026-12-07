# Agent Note: 宿主 0.2.3 alpha 适配与持久化插件记录

Status: implemented

[English](2026-11-30-host-023-alpha-adaptation.md) | 中文

## Problem

0.2.3 alpha 宿主线有部分共同 API，但运行时界面并不相同。alpha.1、alpha.2 使用 React 18 和 tool-executor 包，alpha.3、alpha.4 使用 React 19 和 tool-registry 包；alpha.4 还拆分了 Session 接口与运行时实现，Cordis 版本也不同。任一标签通过的浏览器产物或依赖锁，都不能作为其他标签的验收证据。

宿主冷读取还拒绝社区原先使用的自定义 Session 事件词汇。Room、Local Agent 和 Canvas 必须保留业务历史，同时不能修改官方核心日志格式，也不能把仅供记录的内容放进模型上下文。

## Decision

为每条已采用的宿主线保留独立安装、精确对齐的基线。alpha.1 使用 Cordis 4.1.0 与 Loader/Include/Group 1.1.0；alpha.2 使用 Cordis 4.2.0-alpha.1 与三者 1.2.0-alpha.1；alpha.3 使用 Cordis 4.2.0-alpha.2 与三者 1.2.0-alpha.2；alpha.4 使用 Cordis 4.2.0-alpha.3、三者 1.2.0-alpha.3、Cosmokit 1.10.0-alpha.3 和 Schemastery 3.20.0-alpha.3。Node 下限为 ^24.22.3 || >=26.13.1。四条浏览器构建线都通过 `meta.stylesheets` 提供 CSS，alpha.3/4 使用 React 19 和 Native/PTC 工具注册表。每个标签有自己的锁文件、构建和验收结果。

当前工作目录优先读取 `workingDirectory`；官方目录选择器本身保留原始 header cwd 回退。DeepSeek 请求凭据交给官方账号与鉴权服务处理。移动端准入使用 Connection 服务和官方入口地址。恢复 preset 时导入官方 registry 根导出并折叠 `agentPresetProjectionDefinition`。alpha.1 根入口被无关传递依赖破坏时，回退到该包已经发布的纯 projection 编译文件，绝不静默退回 `default`；seam 台账请求的官方 `./session` 导出落地后移除这条回退。alpha.1/2 保留 executor 解析，alpha.3/4 使用 `ToolStep.capture()`。工具枚举先探测 `getAll()`，再回退到旧的 `schemas()`。headless Agent 只在 registry 配置了默认 preset 时加入组合，并把这个 ID 显式传给 `mount()`；registry 已启用但没有默认值时保持全局组合不变。Collaboration 测试区分请求首次接纳与之后的 `returnClaims()` 重放，每个请求 ID 都保留首次接纳时的作者身份。

在 alpha.4 中，`dsh-session` 保留事件与 Session 接口，`dsh-session-store` 提供具体 Session、Store、插件记录辅助函数和 surface 折叠。创建与恢复通过 `SessionData` 和 `sessions.prepare()`，随后 `enter()`、`announce()`。真实 Store 组合挂载 `PersistedSessionDataService`；离线持久化测试通过 `sessionData.create()` 创建唯一写入者。已经拥有写入句柄的成员镜像使用数组 SessionData，不再取得第二个持久化写入者。重启后有记录但无存活 Agent 的父会话通过 `agents.resume()` 恢复；并发成员入口共享一次恢复，官方句柄由插件负责释放。公共函数参数使用 Session 接口，避免具体类的私有成员名义类型约束。导入这些新运行时入口的包把最低宿主版本前移到 alpha.4；其余包把 alpha.4 记为验证版本，但不宣称所有旧组合都重新通过验收。

Datasets、collaboration 和多宿主探针把模型与原生文件调用迁到 `models`、`desktopFiles`，授权字符串同步修改。Remote 分享测试使用官方 `offeredEndpoints` 提供器，既有查看者权限模型不因接口迁移改变。

成员模型与推理强度控件统一使用宿主通用 Menu 的 Portal 弹层，覆盖外部 CLI、原生 DSH 和旧回退。邀请弹窗的 Provider、CLI 模式与成员来源也共用同一个按钮锚定组件，不再使用原生 select 或单独样式的选项列表。包括原生 DSH 的分组 provider 目录在内，模型字段都支持按 provider、模型名称或 ID 搜索，分组标题随候选模型过滤。Room 表单只提供目录搜索与选择，不再提供临时手输模型 ID 的入口；自定义模型配置统一属于 Local Agent 的设置与配置界面，不在邀请或编辑中设置第二入口。Kimi 的模型映射描述属于目录内容差异，不是另一个菜单组件。

原生模型没有显式强度覆盖时展示目录的 `defaultEffort`，用户选择后才写入覆盖值。输入框和菜单按钮使用宿主 level-4 边框。由于日间 layer-3 实际与卡片同为白色，输入面改为在 layer-1 上混入 4% 标签文字色；消息编辑器使用同样的主题自适应输入面，内嵌文字编辑区与操作区分开。弹窗标题与底部操作独立于滚动表单区域，桌面和手机上都不必滚到底部才能取消或邀请。

Codex 在传输失败时优先保留已有的端点目录。冷缓存若已取得原生 `model/list` 结果，则以 `complete: false` 和明确的未经端点确认原因展示原生元数据；两种结果都没有时保留可重试错误。端点不可达不再导致原生强度元数据消失，同时不会由该回退推断端点可达或凭据有效。

兼容性报告按数字比较 rc 与 alpha 版本及其预发布阶段，`verifiedHost` 与 `minHost` 保持独立。版本下限的变化需要实现与运行证据，不能只依据最近验收的宿主标签。

持久化 Zstandard 日志按真实帧区间读取，而不是从每个看似 magic 的后缀解压：Node 24.22 已支持拼接帧，把每次结果再拼接会重复事件。JSONL 包根没有独立的帧接口，剩余公开入口需求记入 S26。测试区分官方快照与业务读取还原，SystemPrompt 使用真实 projection registry 组合，工具 ID 使用品牌构造函数，PTC 返回 `output`。

### 持久化插件记录

新的 Room、Local Agent、Canvas 事实通过 `appendPluginRecord()` 写入 `plugin:room/*`、`plugin:local-agent/*` 和 `plugin:canvas/*`，并标记 `ignorable: true`，不进入模型上下文。业务读取器只把拥有的记录还原成原来的内存事件名；磁盘记录和关系修复仍保留原始插件记录外壳。浏览器 Room Definition 对实时和冷记录使用同一还原入口。

`scripts/migrate-plugin-session-records.ts` 是显式的离线迁移工具，只处理已知的 v4 纯日志事件。它读取离线存储并写入一个全新目录，保留核心事件、载荷、序号、时间、压缩帧和 header。工具拒绝原地迁移、已存在的输出目录、混用压缩格式、破损帧和不透明的模型上下文元数据。每个输出都用真实宿主读取器重新打开验收。没有启动时自动改写。真实数据必须先获得明确授权，在停机后从已验证的副本迁移；官方代际迁移与 v4 插件记录转换保持分离。读取器展开的关联区间按关系而不是序列化写法比较，官方编译产物通过原生 ESM 加载，确保文档中的 tsx 命令保留传递依赖 rrule 的默认导出。

### 产品边界

Context Lens 保留现有分析和展示，只增加新插件记录识别以及系统段、通知输入保留；本次不切换到官方 Trajectory，也不删减能力。

SideChat 从未发布，直接删包而不是迁到官方 `/side`；之后在复核官方能力的基础上重新规划。删包与宿主日志迁移无关。

Capability Catalog 将符合条件的 MCP 服务器迁到官方管理器，同时迁移凭据引用。单工具禁用仍是硬要求：存在这种策略的服务器回退到原连接器，绝不重复注册。管理界面要等保留过滤策略的用户流程明确后再退役。

## Alternatives considered

**所有 alpha 共用一份产物和锁文件。** 否决：React、工具注册表、Session 运行时与 Cordis 身份不同，依赖组合也是实际运行时的一部分，不是无关的实现细节。

**为避开依赖而导入 registry 的 `src/session.ts` 子路径。** 经运行时和生成器验证后否决：Node 不会对 `node_modules` 下的 TypeScript 做类型剥离，alpha.2 分析器也拒绝非相对的 `.ts` 导入。匹配官方 Loader 后，受支持的根导出可以正常工作。

**扩展 `KNOWN_SESSION_EVENT_TYPES`，或把旧自定义事件名继续写入磁盘。** 否决：正式日志读取器拥有词汇表，事件名还原只能存在于业务读取边界。

**启动时自动改写已有 Session 存储。** 否决：历史迁移必须显式、离线、非破坏，并由宿主读取器验收。

**把 Context Lens 缩减到 Trajectory，或因为 SideChat 替代不完整而保留。** 按产品决定不采用：Lens 保留用于比较，未发布的 SideChat 则退役并重新规划。

**在 Room 内保留各 provider 的临时模型 ID 输入。** 按产品决定否决：它重复模型配置，并让本应只负责搜索和选择的 Codex 与 Kimi 流程产生差异。Room 消费已配置目录，provider 配置界面保留自定义模型输入。

**让整个弹窗滚动，仅用 sticky 吸底操作区。** 否决：长表单初次打开时就必须能触达操作，而不是先向底部滚动。标题与操作区因此在所有视口下都独立于滚动表单。

## Consequences

安装和发布必须选择与宿主精确标签对应的产物。alpha.1 或 alpha.2 通过不能证明 alpha.3/4，alpha.3 与 alpha.4 也不能证明更早的宿主线或互相证明。旧的自定义日志需要显式迁移后才能被严格读取器重新打开，核心日志不需要转换。

MCP 在单工具策略可以无损迁移之前保留两条执行路径。本次兼容工作不意味着其他整包退役。

Context Lens 不推测模型 token 用量。没有任何请求上报用量且官方全日志总量为零时，面板明确显示「未上报」；真实上报的零值仍显示为零。

体验验收还修正了三类界面问题：无 diff 文件不再提示「选择一个文件」，模型错误提示收在所属字段下方且仅保留一个箭头；Canvas 目录选择器由现有框架 props 传入 `renderFactorySlot`，不再手工缺失组装。Worktrees 122 项、Local Agent 644 项、Room 790 项、Canvas Novel 344 项测试通过；浏览器验收覆盖实际 diff、模型提示、目录选择器和零控制台错误。

## Deferred

后续独立评审的能力包括：基于官方消息核心、保留 Room 通知策略的 IM 适配器；基于 `ctx.environments` 的低权限 SSH 实验与证据采集；保留 Web 预览回退的 Office/文档工具接入；明确隐私选择的可选云端语音识别；用 Schedule 观测投递传递 eval/lab 证据。这些都不属于已交付内容。SSH 不继承 Session 沙箱和远端进程监督，SDK 迁移也没有获得 wire 级取消能力。

先与真实 Trajectory 比较，再决定 Context Lens 是否缩减；SideChat 另行重新规划。TaskPilot 可评估官方 Jobs/Subagents 界面，但不能丢掉外部 CLI 中断和模型级轨迹。

部署前的兼容性评审必须根据真实 API 使用和最低宿主验证证据，复核 alpha.4 适配抬高的 42 个版本下限。推进 `verifiedHost` 不能证明需要提高 `minHost`；只有可证明的新运行时依赖才能保留 alpha.4 下限，alpha.3 本身也不是统一最低版本。Library 与学习套件的回退由另一项工作独立处理，本记录不宣称其已通过验证。

## Testing

每个标签都必须独立完成干净构建、全仓测试、脚本与规范检查、真实宿主组合和打包产物检查。测试夹具覆盖真实 JSONL 与 Zstandard 日志、冷恢复、preset 恢复、MCP stdio 执行与凭据轮换，以及浏览器模块和样式加载。不能由其他标签的结果或仅通过 TypeScript 编译来推断通过。

alpha.4 评审使用 `dsh-v0.2.3-alpha.4`（`da0d9842537f`），其安装与完整宿主构建通过。社区递归构建与全仓测试通过，覆盖真实 Session/成员生命周期、四个 provider 家族、Room 和官方 worktree 创建。脚本测试为 421 通过、2 个既有跳过。共享 Session 测试辅助模块通过独立严格 TypeScript 检查。离线迁移测试同时覆盖 JSONL 与拼接 Zstandard 帧，43 个可发布包的 tarball 均通过验证。仓库卫生与插件独立性检查通过。

真实 DeepSeek 请求在 Context Lens 中显示实际用量与缓存命中。Kimi CLI 2.8.1 使用端点凭据完成 Room 邀请、@ 派活、中断、宿主重启和续接。成员直接续接此前因 `parent session … has no live agent` 失败，父会话恢复修复后成功。常驻 ACP 路径产生增量 Room 绘制，并由浏览器的接收/绘制诊断确认。实验室共享用户开关此前关闭了 live，验收时已明确开启；这是一项配置问题，不记为宿主缺陷。

成员控件的后续修正已通过 Room 构建及全部 794 项测试，覆盖邀请菜单的共同行为、按 provider 分组/名称/ID 搜索原生模型、模型默认强度展示、显式强度覆盖的保存，以及独立滚动表单与固定操作区的样式契约。Local Agent 的 645 项测试通过，覆盖表单式目录选择器及既有配置界面。Codex 284 项、消息编辑器 264 项测试通过；后者包含真实浏览器布局，验证独立的文字输入面和视口内的模型菜单。真实 Codex 0.172.0 的 `model/list` 返回了 `supportedReasoningEfforts` 与 `defaultReasoningEffort`，而对应 relay 请求发生连接超时，验证了显式原生回退的必要性。Codex 目录元数据来自原生 `model/list`；系统 CLI 0.163.0 早于这个元数据契约，因此隔离验收实例使用本机已安装的 0.172.0 工具链，不修改用户的全局 CLI。

隔离 alpha.4 浏览器验收确认了日间输入面的区分度、34px 菜单按钮和 14px 箭头。Provider、模式、Codex、Kimi 使用相同的宿主 Menu 几何与材质，表单菜单只保留目录搜索和选择，不再有临时模型 ID 输入。Kimi 保留模型映射说明。原生 DSH 也支持按模型名称/ID 搜索，清空后恢复分组目录。长邀请表单在桌面与 560px 视口下首屏即显示底部操作，滚动时保持固定。Codex 0.172.0 在端点不可达的回退中显示 GPT-6.2-Sol、默认 low 和 low/medium/high/xhigh/max/ultra 选项。原生 DeepSeek 显示当前 High，并提供 Off/Low/High/Max；草稿选择 Off 后取消，保存的 High 不变。真实历史消息编辑器展示内嵌输入面，取消后恢复原文且没有重发。浏览器控制台没有错误。

标题编辑兼容审核把 `engines.dsh` 与 `compat.minHost` 恢复为 `0.1.2-rc.1`，与既有 README 一致，依赖范围同时支持 React 18 与 19。全部 62 项测试在 0.1.2 与 alpha.4 均通过，包括真实浏览器改名。验收在 scaffold 支持时直接注册包，在旧 scaffold 上使用依赖闭包锚点；locale 测试同时覆盖旧版 `settingsScope` 依赖。恢复声明来自这些实际运行结果，不是仅依据历史 README。Context Guard 同样恢复 `0.1.2-rc.1` 下限，52 项测试在两个宿主线均通过。

已完成的最低版本审核将 Canvas、Capability Catalog、Content Preview、Panel Kit、Local Files、Quote、Reader、TaskPilot、Video Studio 和 Worktrees 恢复为 `0.1.5-rc.1`；Asset Manager 与 Asset Suite 为 `0.1.7-rc.1`；Agent Nav、Handwriting、Context Lens 为 `0.2.0-rc.1`；Canvas Novel 与写作套件为 `0.2.2-rc.1`；Datasets 为 `0.2.0-rc.2`、Voice Input 为 `0.2.2-rc.2`；Collaboration 为 `0.2.2-rc.3`。Library 与学习套件保留独立审核的 alpha.3 下限。依赖 SessionData/SessionStore 的 Local Agent、Room、消息工具、File Preview、Game、Eval 及其 provider 伴生包和家族/模式 bundle，以及依赖新版 Connection 认证服务的 Mobile，保留 alpha.4 下限。`verifiedHost` 不作为提高 `minHost` 的证据。

实证包括：0.1.5 上 Canvas 585 项；Capability Catalog 在 0.1.5 上 318 项、alpha.4 上 320 项，覆盖真实 stdio MCP 的启用、发现、停用和凭据轮换；Content Preview 在两个宿主各 87 项；Worktrees 在 alpha.4 上 122 项，0.1.5 上 121 项并通过一个官方工作树池可选跳过；Asset Manager 在 0.1.7 构建成功并通过 57 项；Agent Nav 在 0.2.0 上 24 项、Handwriting 38 项；Canvas Novel 在 0.2.2-rc.1 上 344 项；Datasets 在 0.2.0-rc.2 上 418 项；Voice Input 16 项；Collaboration 在 0.2.2-rc.3 上 102 项。Context Lens 在 0.2.0 上 393 项并通过一个新 Store 专属跳过，真实 HTTP Remote 趋势和原有按请求计算的 token 数均保留。Local Files、Reader、TaskPilot、Video Studio、Panel Kit、Quote 在 0.1.5 上分别为 59、614、93、39、22、110 项。Mobile 在 alpha.4 上 229 项通过、三个宿主特定场景跳过，完整登录对 `connection.authentication` 的显式依赖使其必须保留 alpha.4 下限。当前宿主的完整构建和测试另行列明，不从这些旧版结果推断。

跨宿主验收使用构建后的 tarball 和与宿主匹配的官方依赖，绝不让源码软链暗中选择最新协议。共享客户端构建器读取目标宿主的 `PLATFORM_MODULES`：旧宿主内联 Zod，不留下无法解析的外置依赖。Session 测试辅助模块选择真实 Store 生命周期，工具测试按实际能力选择 executor 或 registry。manifest 的 peer 范围也经宿主自己的 bundle 兼容求值，不只检查 `engines.dsh`。Mobile 保留完整登录流程所需的 `connection.authentication` 显式注入。旧 Markdown 宿主的本地链接保留为文本，旧 Toast 宿主保留归档提示但没有内联撤销动作，旧全日志 projection 继续作为 Lens 原有请求分析之外的可选补充。

最终 alpha.4 递归构建与全仓测试均以退出码 0 完成。全新候选 profile 使用经过验证的 tarball 安装全部 43 个自挂载包和 headless 伴生包，并配合 alpha.4 官方依赖；真实组合 preflight 通过，浏览器页面打开且控制台无错误。提取共享 tarball 安装辅助后，0.1.5 的 Capability Catalog 浏览器场景再次通过，共 318 项通过、两个仅新版管理器场景跳过；随后恢复 alpha.4 构建并通过全部 320 项测试。另在 0.2.0-rc.2 独立构建题集并通过 418 项测试，确认实际声明的下限。全部 49 个已声明兼容下限的包，其 manifest engine 与 compat 字段一致，包括本轮未改变下限的包。

未部署 3080、未发布 npm，也未验证多宿主联合运行。`basic` 镜像检查仍因迁移之外的既有源码/测试差异失败；peer 检查仍报告 `use-sync-external-store@1.2.0` 声明 React <=18，而实际安装的是 React 19。未为掩盖这些结果而同步镜像或改写无关依赖。

生产离线副本中扫描到 6,738 条旧社区记录；候选存储中的 85 个会话共转换 6,689 条，524 份选中的 v4 日志均通过 alpha.3 重开验收。三份历史会话（49 条记录）因官方迁移器拒绝其历史结构（v0 inbox/历史事件处理和 v3 step 关系）而保留原始字节，不计入已恢复数量。所有原始文件均保留在备份中。

此后取得的当前 3080 存储快照经过逐文件哈希校验，共 1,370 个文件、451,149,899 字节。675 份选中的日志包括 527 份当前 v4 文件和 148 份历史 v0/v3 文件。社区转换检查在当前 v4 文件中没有发现仍待转换的旧社区事件，全部 527 份均通过 alpha.4 重开。官方 alpha.4 只读迁移检查未能接受其余 148 份历史文件，当前 alpha.3 读取器也拒绝同一批文件，因此这不是 alpha.4 新增的回退。失败包括不支持的 v0 inbox/preset 结构、v2 system-head 时间顺序、v3 turn/step 关系、两条旧社区事件和一处序号缺口。它们保留在快照中的原始字节，不计入可恢复范围。生产 Session 字节、profile、宿主检出和 3080 进程均未修改。生产宿主切换仍以停机后的新备份和对这些历史会话的明确处置决定为前置条件。
