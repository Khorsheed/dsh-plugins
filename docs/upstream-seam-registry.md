# 上游接缝请求登记处（官方不支持 → 绕行点台账）

- **分类**：T4（需官方运行时/契约扩展）集合
- **状态**：常驻登记处（随用随加，不归档）
- **目标**：集中收集所有"官方不支持该能力、且不接受 PR，我们不得不绕远"的点。每条记录：需求、当前绕行方案、官方落地后的退役条件。官方哪天开闸，这张表就是提交顺序的优先级清单；官方一直不开，这张表就是我们的长期维护成本台账。

## 条目格式

每条一节，字段固定：**需求 / 现状绕行 / 官方落地后的退役条件 / 状态**。状态取值：`绕行中`（线上跑的就是绕行方案）、`待实施`（方案已定未动工）、`已退役`（官方落地，绕行已拆）。

## 条目

### S1. 文件打开路由不可覆盖（产物行 / 正文 mention / 工具结果行）

- **需求**：第三方能替换"打开文件"的目标（官方写死 `workspaces.openPath` → 跳 OS/IDE）。
- **曾用绕行**：turnTail chain 以 `priority: -1` 抢占官方产物行（first-match 选举）；正文 mention 用 document 捕获阶段 click 拦截（三道闸门 + fail-open）。官方**工具结果行**的文件链接（`button.fileLink`）不在拦截面内，留作官方落地后的统一受益者。
- **官方落地（0.1.5-rc.1）**：三处打开入口统一收敛到 `ctx.sidebarRight.openResource()`（ui-chat 的 `openFile` 即 `fileAddressFor` + `openResource`）；`ctx.sidebarRightTabs.register()` 认领注册表（glob patterns + `priority: 'extension'` 默认压过内置）允许第三方接管地址类型；官方 `text` 类型（ui-sidebar-documentpreview）认领 `dsh-resource://file/**`。
- **退役动作**：ui-file-preview 0.3.0 拆除 DOM 拦截、`shell.overlay` 抽屉、`conversation.view` 注册；turnTail 抢占一度拆除又于 2026-09-11 经用户决策恢复为 `priority: -1`（我们的回合产物表格取代官方 deliverables 行——官方大卡间距/密度差且>4 才折叠，见 Agent Note 2026-09-10-ui-file-preview-sidebar-right-s1-retirement）；列表/卡片点击改走 `openResource` / owner `openFile`。工作区外路径造不出 `dsh-resource://file/...` 地址（官方 `file` 资源限定工作区），只剩列表条目——这是资源层语义，不是缝。
- **状态**：已退役（0.1.5-rc.1，@khorsheed/dsh-client-ui-file-preview 0.3.0）。
- **尾巴（旧宿主兼容，绕行中）**：0.1.5 线的 `ui-deliverables` 会把 present 交付文件的 mention 打开到原生默认程序；file-preview 用就地包装统一进 sidebar，resolved 路径取官方 builder 的 `title: path`。rc4 发布物复核时，官方 `forClosing` 已统一走 `owner.openFile`，与本插件的 `openResource` 认领路由等价；但本包 minHost 仍是 0.1.5-rc.1，不能为清理 rc4 而回退旧线行为，故 `mentions-wrap.ts` 与 nested fiber 暂时保留。**退役条件**：minHost 前移到所有支持宿主都走统一 `owner.openFile` 的版本后删除包装；若官方先提供可替换 opener，也可提前按该接口退役。每次升级继续核对 `title: path` 契约和 chat 视图的逐次读取。

### S2. bash/子进程写入的文件不进任何日志结构

- **需求**：bash 工具（cat heredoc、sed -i、python 脚本）写入的文件出现在产物视图。实测：whalesong 游戏会话十几个 HTML 产物几乎全走 bash,fold 完全不可见。
- **现状绕行**："B 通道 + A 采集"——宿主侧采集器监听 `session/event`，从 `tool/call`（bash）命令里提取高精度写入候选（`cat > path` heredoc、单 `>` 重定向、`tee` 非追加、`sed -i`；`cp`/`mv`/`python open` 暂缓），`$VAR`/`~`/相对路径按宿主 env + 会话 cwd 展开，`tool/result` 落定后 `fs.stat` 验证（宁缺毋滥），把确认事实写为版本化 `plugin:file-preview/bash-write`。list 与 turn fold 直接读取这些持久记录；没有记录的旧日志只在读取时回放，不再于 `session/created` 重建内存登记表。
- **官方通道（0.2.2-rc.2 实测）**：真实 V4 工具生命周期与 JSONL 重启读回通过。它解除的是旧「自定义事件无法安全持久化」限制，不是 bash 自动报告写入路径；采集器仍需要。
- **退役条件**：官方 bash 工具在结果 meta 带写入路径（首选）；或执行层落文件写入事件（根治）。届时采集器整体退役，fold 改读官方数据；当前仅内存事实表已退役。
- **状态**：持久化迁移已实施（@khorsheed/dsh-file-preview，2026-11-12；真实 JSONL、list、turnFiles 与旧日志回放验收通过）。官方 bash 尚未自动上报路径，采集器仍保留。

### S3. Code Mode 嵌套派发无 diff 数据

- **需求**:`tool/ptc-dispatch` 事件带 oldText/newText（或 diff hunk)，让 code-kimi 会话的文件也有改动记录。
- **官方能力（rc4 复核，非 rc4 新增）**：`PtcDispatchEventData.meta` 持久化工具的 presentation meta；官方 `write`/`edit` 在其中提供 `diffs`（path、oldText、newText），create 以 `operation: 'create'` + 空 diff 表示。此前「事件无 diff」的判断已过时。
- **退役动作**：file-preview 的列表与回合 fold 同时消费 dispatch meta；create 从参数 content 计数，空 update 不污染统计，旧日志或无 meta 工具继续按不可计数降级。
- **状态**：已退役（2026-10-27 社区消费落地；rc4 发布物复核）。

### S4. Code Mode 派发事件无 turn/step 归属

- **需求**:回合级 fold（变更卡片）需要把嵌套变更归属到外层 turn/step；可由事件直接携带或稳定推导。
- **退役动作**：`tool/ptc-dispatch` 的 `rootCallId` 稳定指向外层 `run_code` 的 `tool/call`，file-preview 用它借出 turn/step；宿主 `turnFiles` 与客户端回合卡片共用同一份按 turn 分组结果，不再存在「列表能归属、卡片不能归属」的两套逻辑。
- **状态**：已退役（归属推导满足需求，rc4 复核；无需再等 dispatch 自带 turn/step 字段）。若官方破坏 rootCallId 与外层调用的对应关系再重开。

### S5. Typert Remote 生成器只在官方构建链

- **需求**：社区仓库能独立生成 `lib/typert.*`(Remote 客户端/宿主产物）。
- **现状绕行**：构建放在官方 checkout 测试位跑（dsh-plugins 的 `build/vitest.ts` 与 gen-typert 已按此搭好）;file-preview 迁移提案里的决策点。
- **退役条件**：官方把生成器作为可独立运行的包发布。
- **状态**：绕行中。**2026-09-29 补充**：`@deepseek-ai/dsh-typert-generator` 已上 npm（0.1.7-rc.2 起 publishConfig public，0.2.0-rc.1 在线，无 bin、库/tsdown 插件形态）——但发布 ≠ 可独立运行：分析器仍 monorepo 耦合（Remote 标记识别与 merged-interface 归属要求所有贡献包是生成器 root 下注册的 workspace 源码包，npm 安装副本不满足，见 `scripts/gen-typert.mts` 头注）。退役条件按"可独立运行"解读，不成立，overlay 绕行保留。

### S6. 官方包 scope 不可发布 → 打包改名的正确姿势

- **需求**：社区包发布到自有 npm scope 时，家族内互相引用（peer、patch 行、lib 产物里的 import specifier）全部换名。
- **现状绕行**:`scripts/pack-dist.ts --family`（已实施，含改写后残留扫描）；注意该脚本在官方仓 scripts/ 下，dsh-plugins 已复制一份。
- **退役条件**：无需退役（这是发布工具，不是绕行官方缺陷）。登记在此因为它源于"官方不接受 PR"的约束。
- **状态**：已退役（工具已自建）。

### S7. 守卫凭证自报制（不含类型检查覆盖证明）

- **需求**:checkpoint/restart 的绿色凭证由守卫自执行命令验证，而不是 agent 自报。
- **现状绕行**：无（guard 是自家包）。建议已整理成交给守卫维护者的一段话（`--gate <cmd>` 方案，含后台触发盲区的开放问题）。
- **退役条件**：守卫包实现 `--gate`。
- **状态**：待实施（ankh-guard 维护者评估中）。

### S8. 官方 SDK JSON-RPC wire 无 turn 级 interrupt/cancel

- **需求**：长驻子实例（`dsh-jsonrpc-agent` / `@deepseek-ai/dsh-sdk-jsonrpc-server`）能被外部优雅中断当前 turn——local-agent live driver 的核心动机就是 runtime 级 cancel（进程不死、会话可续）。官方 wire 只有 `initialize` / `session/prompt` / `shutdown` + 通知流，无 interrupt；`@deepseek-ai/dsh-sdk-client` 注释明确"a timed-out request stays running server-side until the runtime is closed"。
- **现状绕行**：自家 headless bundle（`@khorsheed/dsh-local-agent-dsh-headless`）的 `--serve` 模式自建一条同形制的 NDJSON JSON-RPC wire（`src/wire.ts`，帧格式对照官方 `JsonRpcLineTransport`），interrupt 走进程内官方 `Agent.cancel({kind:'parent'})`——这是自家 composition 调用官方 in-process API，不是 hack。
- **退役条件**：官方 SDK wire 增加 turn 级 interrupt 方法（且保持调用方指定 session id 的懒创建语义）。届时 serve 模式整体退役，provider 的 live driver 改挂官方 server。
- **状态**：绕行中（@khorsheed/dsh-local-agent-dsh live driver + headless serve 模式）。

### S9. `dsh.bundle` 声明把"要被安装"和"要被挂载"绑死

- **需求**：家族内部 bundle（如 `@khorsheed/dsh-local-agent-dsh-headless`）需要声明 patch 供自己的子 profile 引用（app-boot 对 layer 列表里不声明 `dsh.bundle` 的包 fail loud)，但**不能**被 reconcilePlugins 自动挂进交互式组合——reconcile 把声明 `dsh.bundle` 的 profile 直接依赖全部挂进 layer 栈。2026-08-23 P0:headless bundle 作为 prod web profile 直接依赖被自动挂载，其 `code-runtime` insert 行与 web-app 同名行撞 duplicate entry id，全实例 boot 失败。
- **曾用绕行**：纪律 + 哨兵——ops 文档明示"内部 bundle 只作传递依赖"，包内不变量检出 web 组合（`webStartup` 服务存在）即 fail loud,patch 测试钉住撞 id 的行。安装路径不变（传递依赖天然不被挂载）。2026-09-03（i1-walk G3）同一挂载复发。
- **退役方式**：需求被我方设计变更消除（T6，2026-09-05，commit e2de301）——headless 不再声明 `dsh.bundle`，provisioner 把 patch 从 bundle 目录的已知文件名（`cordis.patch.yml`）拷进子 profile 自己的 patch 层；reconcile 对该包永远返回"非 bundle"，旧 profile 的脏行在升级后自动摘除。哨兵不变量与 patch 测试留作防御。上游拆分（`dsh.bundle.autoMount: false` / `profileOnly`）仍是**未来**任何家族内部 bundle 的一般解法；届时内部 bundle 可放心作直接依赖（例如显式锁定版本）。
- **状态**：已退役（2026-09-05，@khorsheed/dsh-local-agent-dsh-headless 我方撤声明；非官方落地）。

### S10. runtime skill 注册的 `source` 只在加载期校验

- **需求**：`ctx.skills.register()` 在注册期就要求（或默认）`source`——官方 `register()` 默认了 `provider`/`invocation` 但不默认 `source`，而加载路径 `validateDefinition` 强制 `source` 为 string：于是注册成功、catalog 正常列出、调用才炸（8.9 的 `dsh-self-restart-guard` 就是这个炸法）。
- **现状绕行**：调用方显式传 `source: 'runtime'`（ankh-guard hotfix f38a616）；并用真实 `SkillRegistry` 的 list + get 往返测试守住契约（记录桩测不出加载期校验）。
- **退役条件**：官方 `register()` 默认 `source: 'runtime'`，或 `validateRuntimeSkill` 在注册期就强制 `source`。落地后调用方的显式字段保留无害，往返测试可保留为行为回归。
- **状态**：绕行中（@khorsheed/dsh-ankh-guard 的 skill 注册）。

### S11. 会话日志的崩溃恢复会写 seq 分叉，且单文件损坏拖垮 session.list

- **需求**:(a) 重启/崩溃打断在途工具调用时，恢复机制不应向日志写入与真实结果冲突的伪"中断"块——seq 空间不应分叉;(b) `session.list` 等读取路径应把损坏的单文件隔离/跳过并警告，而不是整个列表 500(一个坏会话 = 全 home 侧边栏"暂无会话")。
- **实证**:2026-08-28 prod 3080。18:40 部署重启打断 turn 47 step 5 的工具调用，恢复逻辑写入伪中断块，与真实工具结果 seq 重叠(408273 写两遍、内容冲突),`scanLog` 报 `seq gap in committed region`;同时该文件曾被修成单帧，触发 `first frame is not exactly one header line`。两层都只对活体可见。
- **现状绕行**:手工修复(坏文件隔离到 `~/.dsh-official/scratch/quarantine-*/`,删坏分支、保留真实分支、重排帧后放回)。**修复踩坑记录**(下次照此办理):
  1. 整文件 `fzstd.decompress` 会掩盖帧边界——读取器要求首帧恰好只有头部行、每帧都是完整 JSONL 行，必须**逐帧**验证;
  2. 我们的 `fzstd` 依赖是 decompress-only 构建，压缩用 `node:zlib` 的 `zstdCompressSync`;
  3. 验证必须用 harness 自己的 `scanZstdFrames`/`decompressZstdFrame`(`packages/session/session-persistence-jsonl/src/zstd.ts`)跑一遍，只验明文 seq 连续性不够(第一版修复就栽在这:内容对了、帧结构错了);
  4. `session.list` 是每请求现扫，修复文件**不需要重启实例**即可生效。
- **退役条件**:官方恢复逻辑在写伪中断块前检测 seq 冲突并和解(或不写);`sessionPersistence` 的 list/read 对单文件损坏降级为跳过 + 警告。落地后删除本条绕行说明， quarantine 目录里的坏文件样本可留作回归素材。
- **官方落地（≤0.1.7-rc.2，两臂都已就位，2026-09-29 核对）**：(a) 恢复由写句柄持有、closers 对着物理有效的持久化前缀计算（`packages/core/agent-loop/src/index.ts:855`），撕裂尾帧由写路径在首次新 append 前落盘重写（session-persistence README:61）；(b) `listArtifacts` 对 `SessionFormatUnsupportedError`/`SessionPersistenceCorruptionError` 逐文件 `continue`（session-persistence-jsonl/src/index.ts:1070）。0.1.7-rc.2 与 0.2.0-rc.1 之间这些文件零 diff——落地早于本波。手工修复 runbook 留作事故参考，quarantine 样本留作回归素材。
- **状态**:已退役（≤0.1.7-rc.2）。另:ankh-guard 的重启只是 SIGTERM 触发器，官方关机路径(`fiber.dispose()`,5s 宽限)不在途 turn 结算——任何重启方式在工具调用进行中都会产生同样的撕裂,与 guard 无关;guard 侧可选增强是重启前查"静默窗口"(无活跃 turn 才 schedule-exit),已转 guard owner 评估。0.2.0-rc.1 新增 `ToolCallRecovery`（session/src/repair.ts）：失败 step 在 `step/end` 前补合成错误 `tool/result`——事件流消费方（file-preview fold / message-tools / taskpilot）需实测容忍。

### S12. 恢复被撤回的助手文本无法保持 assistant role（@khorsheed/dsh-client-message-tools）

- **需求**：撤回后「恢复」（restore）时，被撤回的**助手回复**应以 assistant role 回到模型上下文，而不是被当作一条新的用户输入。当前 `restore` 把助手文本重放成 `user/message`（plugin source, `op:'restore-assistant'`），模型看到的是 user-role 内容，无法区分「这是历史助手引用」与「用户的新指令」——语义上改变了"助手说的"这个事实，可能被模型误执行。
- **为何不能自包含修**：`assistant/message` 是模型自有事件类型，官方 `assertMessageEventShape` 强制 `source.kind === 'model'` 且有真实 `provider`/`model`，`createAssistantMessage` 也硬编码 `source:{kind:'model'}`；插件无法合法伪造 model source（会谎报审计/语义）。且 harness 对所有 `user/message`（无论 source 是 user/plugin/agent-instructions）一视同仁投影为 user-role 传给模型，**没有**把 plugin 信封转成 system/assistant role 的 API。`agent/pre-step` 只能替换新 claim 的用户消息，`agent/request` 明确不能改模型可见消息——没有诚实的"历史助手内容插入缝"。
- **现状绕行**：仅缓解——保留 plugin-sourced `user/message`，用 `RESTORED_ASSISTANT_NOTICE`(“以下是先前被撤回、现随恢复放回的助手回复”)前缀让模型自己识别；UI 层（`message-tools-restored-assistant`）用官方 `MarkdownText` 渲染成助手排版，所以**界面看起来是助手格式**，但**模型上下文里 role 仍是 user**。缓解不保证可靠（role 就是 user）。
- **官方机制（0.1.6-alpha.1）**：新增 `ctx.sessions.registerMessageProjection()`（`packages/core/session/src/index.ts:925`）——「一个事件类型 → 一个纯解释器」注册表，`project()` 返回对既有 surface 节点消息的不可变改写，**对 role 无白名单校验**；首个一方实例 `image/offload`。**探针（2026-09-15，两轮）**：① 自定义事件类型对第三方不可安全持久化——`validateStoredEvents`（`session-persistence/src/storage-contract.ts:69`）对未知非 ignorable 类型读回即抛，`Session.append` 写不了 `ignorable`，事件清单仓内生成、无第三方注册通道（S2 毒化结论未被解除）；② **fold 组合语义缺失**——对 surface 产出型事件（`user/message`）注册投影会**取代**其节点成员路由：事件 seq 不再进 `surface.nodes`，每条用户消息会从模型上下文消失（alpha 检出实证）。机制为「独立决策事件改写别的节点」设计（image/offload 形态），而第三方决策事件又撞①。**0.1.6-alpha.1 上纯插件 restore 投影没有可点亮形态。**
- **建议的官方改动**：fold 对 surface-eligible 类型先入节点、再应用投影改写（投影与节点成员组合而非取代）；或开放第三方决策事件的持久化准入（`ignorable` append 通道 / 事件名注册）。任一落地，`user/message` 承载投影即纯插件可行（restore 照旧 append 带标记的 `user/message`，投影按标记改写 role）。
- **退役条件**：上述任一官方改动落地后，`restore` 走承载投影，`RESTORED_ASSISTANT_NOTICE` 前缀退场，标本条已退役并写版本。
- **状态**：绕行中（前缀通道仍是线上行为）。投影模块与三道降级闸已交付暗态（@khorsheed/dsh-client-message-tools，2026-09-15：API 探针 + `foldSurface` 语义探针 + 重复注册 catch，0.1.5/0.1.6-alpha.1 行为逐字节不变；上游修复后零代码自动点亮）。提案 `proposals/active/2026-09-15-message-tools-projection-restore.md`。

### S13. 工具注册表不暴露来源（ToolSchema 无 source/owner）

- **需求**：`ctx.tools.schemas()` 只投影 `{ name, description, parameters }`，不携带「官方内置 / 插件 / MCP / 哪个插件注册的」来源。任何下游（能力目录、审计、UI 分组）都无法归因工具来源。
- **为什么 catalog 拿不到**：`ToolSchema`（`@deepseek-ai/dsh-llm`）只有三字段；`ToolsRegistry.schemaOf()`（`packages/core/tools/src/index.ts:1256`）白名单化时硬编码这三个字段。catalog 只能靠 `mcp__` 前缀 / 官方白名单 / 启动时基线差分猜测 channel，于是**启动时已注册的插件工具（`subagent_kimi` / `subagent_dsh`、message-tools 等）全被误判为「内置（推断）」**，插件分段恒为 0。
- **建议的官方改动**：`ToolSchema` 加可选 `source`（`'official' | 'plugin' | 'mcp'`）与可选 `owner`（模块/插件 id）。`register()` 已经过 Cordis `this.ctx` effect（`index.ts:1057`），**layer/模块身份就在作用域内**——host 无需注册方额外传参即可自动捕获来源；`schemaOf()` 把新字段带出即可。全可选 + 缺省 `builtin`，现有契约零破坏。
- **现状绕行**：启发式归因（catalog 侧），不精确；调研后有两条**无需上游改动**的社区路径（`docs/upstream-proposals/2026-08-30-tool-origin-provenance.codex-findings.md`）：①社区自持 `ToolDefinition[Symbol.for('dsh.tool.origin')]` 元数据，经 `ctx.tools.get()` 读回（精确、长期）；②扫已装插件 `dsh.bundle.patch` 的 `toolName` × `ctx.loader.entries()` 活跃条目求交（即时修复已装 self-mounting 插件）。
- **退役条件**：`ToolSchema` 带 `source`/`owner` 后，catalog 的 `attributeToolChannel` 首选读真实来源，启发式退为兜底。详见提案 `docs/upstream-proposals/tool-origin-provenance.md`。
- **状态**：绕行中（@khorsheed/dsh-capability-catalog；提案已写，官方落地即退役）。


### S14. `AgentStatus` 是二元的，无法区分「在跑」与「泊着等用户输入」

- **需求**：任何需要判断「agent 真在干活，还是在等人回话」的插件都拿不到这个事实。`AgentStatus` 只有 `'idle' | 'running'`，而回合阻塞在等待用户输入时（`ask_user_question` 未答、审批未决）状态**仍是 `running`**。
- **为什么拿不到**：`UserQuestionService` 是 provider 注册表，不是 pending-state store，**不存在可查询的待答状态**；SIGTERM 处理器也无法 await，即使有查询也用不上（见 `.agents/notes/implemented/feature/2026-08-23-parked-turn-resume.md` 的 Alternatives）。
- **真实代价**：ankh-guard 的重启恢复把「泊在提问卡片上的会话」当成「被中断的工作」批量续跑。3080 实证（2026-08-23 升级日三次非计划退出）：每次恢复都唤醒这些会话、重放报告、重复提问、白烧 token，用户视角是「非活跃会话集体被叫醒」。
- **建议的官方改动**：`AgentStatus` 增加一个表达「阻塞在人类输入上」的取值（如 `'awaiting-input'`），或提供可查询的 pending-interaction 投影。二元状态无法承载「运行中」的两种截然不同的语义。
- **现状绕行**：过滤移到 resume/deliver 路径（SIGTERM 快照本身不动，它 await 不了），在那里判定并跳过泊着的会话；同一处也捕获「快照之后才泊住」的竞态。见 `packages/ankh-guard/src/restart-context.ts`。
- **退役条件**：官方能区分两种 `running` 后，ankh-guard 改为直接读状态，删掉 resume 路径上的过滤。
- **影响面不止 guard**：taskpilot 的任务胶囊、room 的成员状态、mission 的 attempt 判活，凡是要显示「这个 agent 在忙还是在等你」的地方都会撞同一堵墙。
- **状态**：绕行中（@khorsheed/dsh-ankh-guard）。

### S15. `establishCatalogChild` 不在包导出面上（remote run 无法复用官方 catalog 写入路径）

- **需求**：自建子会话的 subagent provider（remote run,`run.localAgent` 缺位）需要向父会话 append `subagent/catalog` 发现行,官方 runtime 只代写 in-process 子会话（`SubagentRuntime.start()`）。官方 helper `establishCatalogChild()` 存在于 `packages/subagent/subagent/src/catalog.ts`,但包 exports 只有 `.`/`./internal`/`./invariant`/`./client`/`./typert`/`./remote`/`./src/*`,且 npm 产物不带 `src/`——发布线上不可导入。
- **现状绕行**：家族核心内联同构写入口 `establishSubagentCatalogChild()`（`@khorsheed/dsh-local-agent`）,payload 与上游 helper 逐字节一致,事件类型仍消费官方包的 `SessionEventMap` augmentation（上游 schema 变动在这里是编译错误）。四家 provider 在 fresh 轮 descriptor 落定后调用。见 `.agents/notes/implemented/feature/2026-09-10-subagent-catalog-remote-runs.md`。
- **建议的官方改动**：把 `establishCatalogChild`（及 `SUBAGENT_CATALOG_VERSION`）从 `@deepseek-ai/dsh-subagent` 包根导出——runtime 自己已经 import 它,导出只是把它抬进 index 的 export 列表。
- **退役条件**：包根导出该 helper 后,本地内联实现改为 re-export/直调,删掉重复 payload 构造。
- **状态**：绕行中（@khorsheed/dsh-local-agent 家族）。


### S17. 插件自有事件无法进入 Remote 事件转发白名单（客户端收不到插件的宿主侧变化）

> 编号说明:`S16` 这个槽位已被 context-observability 一线标记为「随需求撤回」,那条需求撤回后
> 从未落库,槽位空置;此处跳过它取 `S17`,避免把两个不同缺口读成同一个。(提案文档本身已于
> 2026-09-23 撤回入库,不在仓库;撤回前那版的编号总表可从 git 历史 `fa890442` 取回。)

- **需求**：插件想把自己 host 侧的状态变化推给已挂载的浏览器表面（worktrees 的活跃 worktree 被模型工具切换、另一 client tab 切换、host 侧文件监听触发），而不是靠客户端周期性重读。Typert 协议本身支持：`ctx.remote.$on(event, listener)`（客户端）+ 宿主侧 `@mode emit` 的 cordis 事件（`dsh-typert-protocol` 的 `TypertRemoteEvent = Extract<TypertForwardableEvent, keyof TypertRemoteEventSelection>`）。
- **现状**：转发集合由官方 `@deepseek-ai/dsh-api-remotes` 的**静态数组** `API_REMOTE_FORWARDED_EVENTS`（`packages/api/remotes/src/remote-events.ts`）决定，宿主装配循环逐条 `ctx.on(...)` 转发（同包 `src/index.ts:50`）。插件既不能在自己的 manifest 里加条目，也没有 profile 级开关；本仓 0 处使用 `$on`（`grep -rnF '$on(' packages/*/src`），因为没有任何插件能收到自己的事件。
- **现状绕行**：只用官方已转发的事件——`api-session/status(sessionId, running)`（Agent 起停，即轮次边界，模型工具刚跑完）与 `api-session/activity(sessionId, updatedAt)`（用户消息推进会话活动）。worktrees 的会话头徽标在这两件事上重读 summary，另加"窗口重新获得焦点/可见"与"tab 侧任何刷新推版本号"两条本地通道；**不做周期轮询**。见 `.agents/notes/implemented/bug-fix/2026-09-23-worktrees-badge-invalidation.md`。
- **建议的官方改动**：让转发集合可被插件贡献（例如 `TypertRemoteEventSelection` 之外再加一个运行时装配入口/插件 manifest 字段），或提供一个通用的"插件自定义通知"通道。最小版本：把 `API_REMOTE_FORWARDED_EVENTS` 的消费点改成"官方默认集 + 插件声明集"。
- **退役条件**：插件可声明并 emit 自己的事件并被客户端 `$on` 收到后，worktrees 的 worktree 变化改走真推送；`fs.watch` 实时 dirty 也才有可能（当前"盯着看 + 外部进程改文件"无法纯事件覆盖）。
- **消费方（2026-10-27 加入；2026-10-31 校正用途）**：`@khorsheed/dsh-game`——协作间成员的 `game_open` 可以在主会话没有上述官方事件时改变绑定项目，所以页面可见时每 6 秒读一次 `liveVersion`，只在绑定变化后刷新当前 tab（见 `packages/game/src/client/index.ts`）。自动导航已由答案目的地行和 `startNavFollower` 负责，不依赖该轮询。宿主开放插件事件转发后，绑定变化改走 `$on`，工具不变。
- **状态**：绕行中（@khorsheed/dsh-worktrees；@khorsheed/dsh-game）。

### S18. 插件无法往会话里投「只通知、不触发执行」的系统事件（实验生命周期回流到发起它的会话）

- **需求**：评测实验由会话里的 agent 起草、人在实验室 tab 批准启动，之后运行完成、判官判完、人工评估完成三个节点要回到发起它的会话里各留一条通知（「lean-vs-full-p0 跑完了，去人工评估」），只给人和 agent 看，**不触发 agent 执行**。一个会话可以同时有两个以上实验，所以不能靠会话头或 composer 上的单个「当前实验」常驻位来代替。
- **现状**：`appendPluginRecord()` 已允许插件写入版本化 `plugin:*`、`ignorable: true` 的持久记录；不识别的宿主保留并跳过，记录不进模型 surface，也不唤醒 agent。普通 `Session.append` 的事件准入与这条独立通道不要混用。run 记录上的 `originSession`（`packages/eval/src/faces.ts`）仍只在传了 `parentSessionId` 时才写，命令行发起的 run 没有。
- **现状绕行**：「实验」tab 标签上显示本会话发起、需要人处理的实验个数（`conversation.view` 的 `label` 是函数，宿主是否随状态重绘待证；不重绘就不显示这个数，不用 DOM 锚点硬改）+ 实验室列表的「需要你处理」分组 + agent 用 `eval_run_status` 读。要求退路本身就够用，不是临时凑合。见 `proposals/active/2026-09-23-eval-journey-redesign.md` D3 与 `profiles/eval/docs/ui-spec.md` §五「跨面旅程」。
- **官方通道（0.2.2-rc.2 实测）**：真实 JSONL 写入并读回插件记录成功，`pluginRecordOf` 可识别，`foldSurface` 模型节点为 0。它满足「只通知、不触发执行」，但不适用于需要进入模型上下文的内容。
- **退役条件**：eval 在三个节点往 `originSession` 投通知；tab 计数降为辅助（可留可拆），`eval_run_status` 不变。
- **状态**：已实施（@khorsheed/dsh-eval，2026-11-12）。三个完成节点按 run/ticket 去重写 `plugin:eval/lifecycle`；通知位于 `groupTree: 'turn'`，点击只提交实验室 focus，不唤醒 Agent、不自动导航。真实 JSONL 重启、94 个 eval 测试文件与 rc.2 Chromium 组合验收通过；未声称存在通用 Remote 插件事件转发通道。

### S19. 自定义 preset 无法携带「模式说明 / 如何使用」（guide 文案写死在内置 id 上）

- **需求**：插件声明的 preset（开发/评测/写作）想给和内置 preset 一样的「模式说明 / 如何使用」文档 tab。
- **现状**：guide 文案硬编码在 `packages/client/ui-agent-preset/src/client/PresetGuideDialog.tsx:19-34` 的 `guides` Map（键为 standard/ptc/minimal/cordis 四个内置 id），`presetGuide(id, trust)` 仅在 `trust === 'system'` 时返回；`PresetDefinition`（`packages/preset/agent-preset-registry/src/definition.ts:5-11`）没有任何文档字段，声明式 preset 行无处携带。
- **现状绕行**：无——信息只能塞进 `description` 卡片短文或包 README，设置页看不到。
- **建议的官方改动**：`PresetDefinition` 增加可选 `guide` 字段，`presetGuide` 先读 declaration 再回落硬编码表。详见 `docs/upstream-proposals/2026-09-30-preset-guide-declaration.md`。
- **退役条件**：官方落地后，各模式包（`@khorsheed/dsh-<mode>-suite`）在自己的 preset 声明上补 `guide` 字段。
- **状态**：提案待上游评审（原载体 @khorsheed/dsh-presets 已于 2026-10-24 退役，preset 行现归各模式包）。

### S20. 会话视图无公开滚动 API（插件无法把对话滚动到指定 turn）

- **需求**：context-lens 面板切换 turn 时，会话视图同步滚动到该 turn（面板是「看这一轮发了什么」的入口，两边指到同一轮才算联动）；「定位到最新 turn」需要滚到底。
- **现状**：滚动能力（`scrollToTurn` / `scrollToTurnAtOrAfter` / `scrollToBottom`）是 ui-chat `ChatView` 的内部实现（`packages/client/ui-chat/src/client/chat/use-chat-viewport.ts`），没有 slot、没有 cordis 服务、没有 Remote 动词暴露给插件。
- **现状绕行**：DOM 锚点 + 兜底（AGENTS.md 许可的最后手段）。turn 行自带稳定属性 `[data-chat-turn="<hostTurn>"]`（ChatNodeSeat/ChatGroupSeat；`use-chat-viewport.ts:260` 的官方兜底用同一选择器），会话滚动容器是 `[data-conversation-scroll]`（ui-conversation `ConversationContent.tsx:197`）。context-lens 客户端在切 turn / 从动作行图标带参打开时按 `data-chat-turn` 精确匹配滚动，未挂载（虚拟列表翻页）时落到 DOM 序上最近一个 ≥N 的可见 turn 行（与官方 `scrollToTurnAtOrAfter` 同语义），「最新」按钮优先 `scrollport.scrollTo(scrollHeight)`、否则滚最大的 turn 行。房间普通轮次按已记录的 `messageId` 匹配用户消息；重启续跑按 `room/dispatch` 的 seq 定位自己的 `room-auto-continue` 节点，自动和没有独立用户消息的手动续跑都走这里，不把任务根的 id 误当当前消息。全程 `prefers-reduced-motion` 降级为 instant，找不到锚点即静默 no-op。见 `packages/context-lens/src/client/scroll-sync.ts`。
- **建议的官方改动**：在会话级 client kit（ui-session 或 ui-conversation 的服务面）暴露 `scrollToTurn(turn)` / `scrollToBottom()`——官方实现就在 `use-chat-viewport.ts`，提为服务即可；插件不再读 DOM。
- **退役条件**：官方服务落地后，删 `scroll-sync.ts`，面板改调官方服务；核对锚点属性（`data-chat-turn` / `data-conversation-scroll`）是否在官方重构中改名。
- **状态**：绕行中（@khorsheed/dsh-context-lens）。

### S21. 「最终答案」锚定取 turn 最后一个 step draft，尾部无回复的 step 会吞掉折叠态的回复

- **需求**:ui-chat 的 `latestAnswer`(`packages/client/ui-chat/src/client/conversation-nodes/turn-process.ts`）把「最终答案」锚定在 turn 的最后一个 step draft；而 location index(ui-conversation `location-index.ts`）给任何带 (turn, step) 坐标的事件都建 draft。于是一个只有流式帧（或悬挂内容、无 assistant 消息）的尾部 step 让锚定失败（`answerAnchorSeq = null`)，折叠时整轮内容——包括回复——都进「已完成」折叠块。
- **现状绕行**:kimi live 驱动让同一 generation 的 think/text 流共享一个预约 step，被折叠消费的预约不再留下空 step（见 Agent Note `.agents/notes/implemented/bug-fix/2026-10-23-kimi-shared-stream-step.md`)；但任何「尾部 step 无回复」的形态（跨 generation 的评论性文本、其他 provider 的悬挂流）仍会触发。
- **建议的官方改动**:`latestAnswer` 回走到最后一个带回复内容（`hasAssistantReplyContent`）且无 tool-call 的 step，而不是取最后一个 draft。
- **退役条件**：官方改成回走语义后，任何尾部空 step 都不再吞回复；我们的共享预约可保留（它同时是更贴宿主形态的实现）。
- **状态**：绕行中（@khorsheed/dsh-local-agent-kimi)。

### S22. `ctx.web.fetch` 无法按调用指定提供方，原始 HTML/XML 消费方被全局开关改成 Markdown

- **需求**：要原始文档的消费方（灵感空间阅读器的订阅源与文章提取：按 `<?xml`/`<rss`/`<feed` 判订阅源、HTML 提取器取正文、按落地 URL 判跨站重定向）需要拿到目标站点的原始响应。0.2.1-rc.2 起官方网页搜索设置页的「启用新版 Web 搜索 API」一个开关同时改写 `web.searchProvider` 与 `web.fetchProvider`，抓取改走 `deepseek-fetch-api`：`body` 是 Markdown（`kind: 'text'`）、`statusCode` 恒 200、`url` 恒为请求地址。`WebFetchRequest` 只有 `url`，`WebRuntime` 不暴露提供方注册表，插件无法指定「这次走本地 HTTP」。
- **现状绕行**：阅读器在官方 web 服务上用自己持有的 `HttpFetchProvider`（`@deepseek-ai/dsh-web-fetch-http`，可选 peer）抓订阅源与页面，策略与错误同默认 `http` 行；上限改由阅读器行的 `fetchLimits` 配置（Agent Note `.agents/notes/implemented/bug-fix/2026-10-24-reader-own-http-fetch-provider.md`）。
- **建议的官方改动**：`WebFetchRequest` 加可选 `provider`（或 `accept: 'raw' | 'markdown'`），或公开按 id 取提供方的只读查询；HTTP 提供方的网络策略照旧由它自己负责。
- **退役条件**：官方能让单次调用指定 HTTP 提供方（或声明要原始响应）后，阅读器回到 `ctx.web.fetch`，删掉 `document-fetch.ts`，`fetchLimits` 改回由 `web-fetch-http` 行配置。
- **状态**：绕行中（@khorsheed/dsh-reader）。

### S23. 工具事件只有镜像写入时间，没有真实执行区间

- **需求**：`tool/call.time` / `tool/result.time` 表示会话事件追加时间；外部 CLI 镜像在结果已知后连续写两条事件，执行耗时因此被压成几毫秒。宿主需要标准的可选 `tool/result.execution { startedAt, endedAt, source }`，让原生工具、外部镜像、`sessionStats` 与观测插件共用真实执行区间；只有 duration 无法支撑时间线和并行去重。
- **现状绕行**：local-agent 的 Kimi、Claude Code、Codex 在 `tool/result.meta.localAgentTiming` 写入版本化执行区间；Kimi 取 wire 时间，Claude 取记录时间戳，Codex 配对增量开始/完成通知。Context Lens 的实时与回填通道优先读取，缺失或非法时回退到 envelope 时间差。旧镜像日志仅凭自身无法修正；宿主 `sessionStats.toolMs` 仍是旧口径。
- **建议的官方改动**：`SessionEventMap['tool/result']` 增加可选执行区间并保证持久化往返；原生工具执行路径产生该字段，`sessionStats` 优先按它累计。字段缺失时所有消费者保留旧日志回退，不篡改 envelope `time`。完整提案：`docs/upstream-proposals/2026-11-02-tool-execution-timing.md`。
- **退役条件**：宿主升级时核对 core/session 类型、原生或外部生产路径、session-stats 消费是否齐备。落地后三家 provider 改写标准字段，Context Lens 优先读标准字段并保留旧 meta 回退一个兼容周期，随后停止写 `meta.localAgentTiming` 并删除本条。
- **状态**：绕行中（@khorsheed/dsh-local-agent 家族 + @khorsheed/dsh-context-lens）。


- 新增条目：发现"官方不支持 → 绕行"即登记，先登记者在提案总表更新计数。
- 条目退役：官方落地后同一 PR 里拆绕行 + 标 `已退役` + 写明退役版本。
- 每次官方升级：逐条核对"退役条件"是否已满足（S1 的核对清单可以直接抄进升级 checklist)。
- 2026-09-15 全量核对（`0.1.5-rc.1 → 0.1.6-alpha.1`，区间约 804 commits）：S12 部分落地（`registerMessageProjection`），转待实施；S2/S3/S4/S8/S10/S11/S13/S14/S15 均未落地，绕行保留；S5 维持（npm 生成器 exports 无变化，monorepo 耦合结论不变）。适配波次见提案 `proposals/active/2026-09-15-host-016-adaptation.md`。
- 2026-09-29 全量核对（`0.1.7-rc.2 → 0.2.0-rc.1`，区间 261 commits）：**S11 已退役**（两臂落地均早于 0.1.7-rc.2，见条目）；S5 生成器已上 npm 但仍 monorepo 耦合，不退役；S2/S3/S4/S8/S10/S12/S13/S14/S15/S17/S18 与 meta-pack reconcile、browser-auth（cookie 仍无 `Secure`、`--host 0.0.0.0` 仍拒）均未落地，绕行保留。S3/S4 注意：事件已在此之前改名 `tool/ptc-dispatch`（payload 未变）。0.2.0-rc.1 无插件面 API 删改（唯一硬 break：`runNativeCommand` 新增必填第 4 参 `window`）；新能力：`ctx.otel` 共享 OTel 服务、`Volatile<T>` 配置模式、`ISessions.fork` 的 `onCreated`、schedule 转为可选 bundle（web 默认组合不再含 `time-context`/`schedule`/`ui-schedule` 三行）。
- 2026-10-24 全量核对（`0.2.1-rc.1 → 0.2.1-rc.3`，release 分支 15 commits）：S1–S21 均未落地，绕行保留；新登记 **S22**（全局 Search/Fetch API 开关把原始文档抓取改成 Markdown）。新能力：三处「更多」菜单与 Pin（`sidebar.panellist.actions` / `conversation.session.header.views.actions` / `sidebar.right.tab.guide.actions`）、`DraftInitializationOptions.whenDraftExists`、新会话按预设复用空白会话、DeepSeek API key 路由跟随官方 `/models`。适配波次见提案 `proposals/active/2026-10-24-host-021-rc3-adaptation.md`。
- 2026-11-12 全量核对（`0.2.2-rc.1 → 0.2.2-rc.2`，区间 1568 commits）：S2/S18 的 `appendPluginRecord` 消费端迁移已实施，file-preview 仍保留 bash 写入采集器；MCP manager 已接管目录中完整启用的服务器，单工具过滤保留旧桥；transcribe 已接入官方语音 provider 并通过真实短 WAV，实验语音 UI 不进生产默认组合；worktrees 的官方池创建已迁移并保留 Forge 评审入口，通用管理与旧路径不删；context-lens 已接入官方全日志总量，TaskPilot 沿用官方 Job roster，Room 保留外部 CLI 与跨房协调；client-session-title-edit 曾短暂退役，随后因原位编辑需求恢复并保留；S12 的真实 fold 探针仍不成立；S8/S10/S13/S14/S15/S17/S19/S20/S21/S22/S23 均未落地。新能力：Markdown fence HOC slot、MCP manager、Subagent 命名与批量 Session append、Forge/Team、官方 worktree 归档清理、官方 speech-to-text 与 Stats。两轮去向及未解锁项见 `proposals/active/2026-11-12-host-022-rc2-official-capabilities.md`。
- 2026-11-13 全量核对（`0.2.2-rc.2 → 0.2.2-rc.3`，区间 6 commits）：S8/S10/S12/S13/S14/S15/S17/S19/S20/S21/S22/S23 均未落地，S2 的 bash 路径上报与 S5/S7 也未变化，现有绕行保留。新能力：实验性 DeepSeek 官网会话导入、`sidebar.session.action`、可复用 `workspace.picker` 及其 `workspace.picker.directoryFlow`。mobile 已补第三个目录流程槽；纯路径选择仍未开槽，`uiWorkspace.pickDirectory` 适配保留。官方导入产生标准 Session，可由现有消息、统计与任务插件继续消费，但不构成任何社区整包的退役证据；标题原位编辑继续保留。适配记录见 `.agents/notes/implemented/process/2026-11-13-host-022-rc3-adaptation.md`。
- 2026-11-19 全量核对（`0.2.2-rc.3 → 0.2.2-rc.5`，含 rc.4/rc.5）：S2/S5/S7/S8/S10/S12/S13/S14/S15/S17/S19/S20/S21/S22/S23/S24 的退役条件均未满足，无整包退役。rc.4 的 `CONTENT_REFUSED` 只提供拒答错误语义，message-tools 恢复须排除拒答 attempt，S12 的 role 投影仍不成立；LiveShare 仅修复 Desktop worker 的 Electron Node mode，不扩大授权面。rc.5 给 `WebSearchRequest` 增加可选 `llmProvider` 并按模型路由选择搜索，`WebFetchRequest` 与按调用选择原始 HTTP 的能力未变，reader 的 S22 绕行和 capture 均保留。子 dsh 与评测组合显式固定 rc.5 前的 Search API + HTTP fetch，普通模式继承官方自动选择。适配记录见 `.agents/notes/implemented/process/2026-11-22-host-022-rc5-adaptation.md`。

### S24. 分享权限尚未贯穿第三方 CLI 的排队执行

- **需求**：第三方 Room/local-agent 在真实执行（含重启恢复）前读取可信分享身份、刷新并校验执行资格，响应撤销/过期。当前参与者阶段沿用目标 Agent 的既有权限，新沙箱及完善旁观模式不作为前置条件；参与资格与文件系统档位仍应分别表达。
- **现状绕行**：尚未上线。插件已补普通 Room 作者/并发重试、成员 Session 资源声明，以及[持久执行权限与准入复查](../.agents/notes/implemented/feature/2026-11-15-participant-execution-ledger.md)。本地独立身份、原生 Gateway/UI 和真实 Kimi 已跑通两人同项目、子会话续聊、撤销后排队拒绝；另有真实 Gateway 与官方分享策略资源隔离测试。0.2.2-rc.3 的 `view/write` 是原生工具档位，均可驱动受限会话；write 工具集不含 CLI 委派。开放插件 Remote 并不会把原生执行上限应用于它启动的 CLI。现有演示权限及 owner 凭据不升级为正式参与权限，完整多人验收保持未完成。源码证据、已验证范围和可复现测试见[执行权限提案](../.agents/notes/proposed/architecture/2026-11-15-shared-cli-execution-authority.md)。
- **官方落地后的退役条件**：接通官方身份及授权刷新生命周期，完成真实身份下的两人同项目、活动访问撤销和排队恢复拒绝后关闭此缺口；旁观和额外进程隔离另行验收，不阻塞当前参与者阶段。无需另造登录系统或维护宿主分叉。
- **状态**：插件执行账本部分已实现并通过本地双宿主验证；真实认证/授权刷新和项目范围集成待完成。未向上游提交，未修改上游源码。

### S25. Preset Session projection 缺少可独立加载的公开运行时入口

- **需求**：Room 与 ankh-guard 冷恢复必须只读会话 header 和日志，恢复实际 preset，不能为了读一个纯 projection 加载完整 registry、Loader 和 Settings，更不能在导入失败后静默退回 `default`。
- **现状**：registry 根导出包含 `agentPresetProjectionDefinition`，但 alpha.1 根导入会经 `dsh-app-boot` 碰到 Loader 未导出的 `EntryValidationError`；旧 `dsh-agent-presets` 又碰到 `settingsNamespace` 导出缺失。`src/session.ts` 虽在 exports 中，Node 不会对 `node_modules` 下的 TypeScript 做类型剥离，旧 typert 也拒绝该非相对 `.ts` 导入。已验证同一 npm 包的 `lib/types/session.js` 可独立正确折叠。
- **现状绕行**：先试官方根导出；仅在它的传递依赖图损坏时，通过公开的 `package.json` 定位并加载包内已编译的纯 projection，缺失模块仍走原降级路径。此内部文件路径不是新的稳定契约，不能扩展为其他深层导入。
- **建议的官方改动**：在 `dsh-agent-preset-registry` 暴露 `./session`，types 指向 `lib/types/session.d.ts`、default 指向 `lib/types/session.js`，并修复或隔离根入口的 Loader/Settings 传递依赖。不能让恢复业务 preset 依赖无关的 Loader 类名。
- **退役条件**：公开、无额外运行时副作用的 Session projection 入口发布，并由真实冷恢复证明原 preset 恢复后，删除编译文件回退，只保留公开调用。
- **状态**：绕行中（@khorsheed/dsh-room 与 @khorsheed/dsh-ankh-guard）；上游未修改。

### S26. Zstandard 帧工具缺少可独立加载的公开运行时入口

- **需求**：local-agent-dsh 要读取宿主持久化的多帧压缩日志。每个完整帧只能解压一次；Node 24.22 已能解压拼接帧，从每个 magic 位置截断再拼接会重复历史事件。
- **现状绕行**：按帧头、块大小和校验尾部扫描真实帧区间，再逐帧解压，保留断裂尾帧之前的内容。JSONL 包根只导出组合服务，未导出 `scanZstdFrames` / `decompressZstdFrame`；`src/zstd.ts` 虽被 exports 暴露，Node 不会对 `node_modules` 下的 TypeScript 做类型剥离，不能作为生产运行时捷径。离线迁移脚本可以使用宿主检出的编译实现，但插件不能把该内部路径当作公开 npm 接口。
- **建议的官方改动**：为 `dsh-session-persistence-jsonl` 增加公开 `./zstd` 导出（types 指向 `lib/types/zstd.d.ts`、default 指向 `lib/types/zstd.js`），或从包根导出扫描与逐帧解压函数；发布物要包含对应实现，不能只导出源码文件。
- **退役条件**：公开、可独立加载的帧接口发布，并由多帧日志、旧文件名和断裂尾部测试证明后，删除本地帧扫描，只保留官方调用。
- **状态**：绕行中（@khorsheed/dsh-local-agent-dsh）；上游未修改。

### S27. 会话活动注册表不能按 Agent 与任务归并不同来源

- **需求**：Local Agent 的外部成员身份、Room 的执行记录、原生子代理与后台作业需要按“执行者／工作”归并，同一外部成员的静态目录与实时状态只能出现一次；各来源仍拥有自己的停止、跳转、展开内容和释放生命周期。
- **现状绕行**：alpha.1 的 `sessionPanelActivities` 让每个插件独立注册分栏，Local Agent 与 Room 只能分别展示，Room 复用本机 CLI 的成员因此被重复计数。公开接口不能替换或合并原生分栏，社区集中聚合又会重复事实所有权。
- **建议的官方改动**：为 `SessionPanelActivity` 增加可选 `group`，为条目增加 `mergePriority` 与 `sourceActivityId`。组内按条目 ID 去重，保留来源 Slot 与观察生命周期，Agent 与任务使用不同实体空间。提案：`docs/upstream-proposals/2026-12-13-session-activity-groups.md`。
- **退役条件**：官方发布等价的归并接口，且原生子代理、外部成员、Room、后台作业与共享任务的浏览器验收证明不重复、不丢失操作和释放生命周期后，删除原始分栏回退。
- **状态**：待实施（独立上游原型已通过聚焦测试与构建；官方 alpha.1 未包含，未修改跟踪的宿主检出）。

- 2026-12-06 全量核对（`0.2.3-alpha.3 → 0.2.3-alpha.4`，区间 737 个非合并提交）：S8/S10/S12/S13/S14/S15/S17/S19/S20/S21/S22/S23/S25/S26 的退役条件均未满足，S5/S7 也未变化。S2 新增的官方 `workspace-changes` 可补足 live Git 工作树内的 shell 改动，但快照外与非 Git 路径不覆盖，摘要与 diff 又只随 live Session 保存，故持久 bash 写入采集与冷历史回读保留，file-preview 可接入官方实时数据而非整包退役。S12 的 `foldSurface` 虽迁至 `dsh-session-store`，投影计划仍不加入 surface，恢复角色绕行保留。新能力可独立接入：聊天选区交互（`uiConversation.interactions`）、用户消息动作槽、会话活动来源、普通会话自动续跑、IM 与运行时机器人、工具远程执行环境、Office/文档、SessionData/SessionQuery。聊天选区只关闭通用选区提案的会话区部分，文档预览与来源锚点仍未开放；`sessionActivities` 不是会话列表 running 租约，直接 `api-session/status` 的贡献仍需保留。四类去向与退役边界见 [alpha.4 能力盘点](../.agents/notes/proposed/architecture/2026-12-06-host-023-alpha4-capability-review.md)。

- 2026-12-12 全量核对（`0.2.3-alpha.4 → 0.3.0-alpha.1`，区间 561 个非合并提交）：S8/S10/S12/S13/S14/S15/S17/S19/S20/S21/S22/S23/S25/S26 的退役条件均未满足，S5/S7 也未变化。S12 的投影仍不加入 surface 节点；S14 可由 `sessionPanelActivities` 展示 attention，但宿主 `AgentStatus` 仍是二元；S26 的 JSONL 包根仍不导出独立 Zstandard 运行时，S25 仍无公开 `./session`。新解锁：mobile 可改用一次性 QR、配对审批、Device Hub 逐设备撤销与在线状态，保留移动布局、iOS 壳和隧道；lab/eval 可在改名后的 `exec-host`、托管 Node/ripgrep、沙箱与文件复制上启动远程实验；local-agent-dsh 可用 `sdk-preset` 做一次性/续接 parity，S8 未闭合前 serve 不删；Connectors、Forge、Computer Use、Inspector 与源码行导航均可分项接入。侧聊和 rewind 是默认不安装的实验包：quote/reader 只做可选结合，message-tools 不用归档 fork 的 rewind 取代原位编辑/恢复。无整包直接退役。四类去向见 [alpha.1 能力盘点](../.agents/notes/proposed/architecture/2026-12-12-host-030-alpha1-capability-review.md)。

- 2026-12-14 全量核对（`0.3.0-alpha.1 → 0.3.0-rc.2`，精确标签 `741a7ae1a55f..3c8592f5417a`）：S2/S5/S7/S8/S10/S12/S13/S14/S15/S17/S19/S20/S21/S22/S23/S24/S25/S26/S27 的退役条件均未满足，无接缝或社区整包退役。新增 `conversation.session.panel.activity.item.actions` 可供 local-agent / room 增加行尾操作，但没有 `group` / `mergePriority` / `sourceActivityId`，S27 不归并；LiveShare 仅新增 CUA owner-only 端点分类，S24 不关闭。Computer Use 转为内置设置，`cua-mcp` 成为随发行版提供的 profile，可启动四家 local-agent provider 的显式桌面能力探针及 lab/eval/gamedev 验收；旧 `cua-bundle` 改走 `ui-cua.enabled`。实验 rewind 被官方删除，社区源码无 rewind 或旧 CUA bundle 引用，message-tools 继续保留原位编辑与恢复。四类去向见 [rc.2 能力盘点](../.agents/notes/proposed/architecture/2026-12-14-host-030-rc2-capability-review.md)。

- 2026-12-23 全量核对（`0.3.0-rc.2 → 0.3.0-rc.5`，精确标签 `3c8592f5417a..42235f1263a2`，npm `next` 为 rc.5、`latest` 为 rc.4）：S2/S5/S7/S8/S10/S12/S13/S14/S15/S17/S19/S20/S21/S22/S23/S24/S25/S26/S27 的退役条件均未满足，无接缝或社区整包退役。Computer Use 与 `computer-use` skill 默认开启，`appCastOverlays` + `app-cast.overlay` 可供 lab/eval/gamedev 做桌面验收标注，CUA-MCP 可启动四家 provider 的显式授权探针；这些能力不自动授予外部 CLI 或 Room 参与者桌面权限。`userQuestions.ask({timeoutMs})` / `watchTimeout` / `holdTimeout` 只适用于普通 live root Agent，仍拒绝 delegated 调用方且不承载 Room 的跨重启补答，S14 也不因此关闭；新增两个 owner-only Remote 分类不关闭 S24。`tool-registry-native.allow` 与 `working-directory-context.required:false` 供新 preset 声明使用，当前无社区过滤代码可拆。Bash/Pwsh 执行接受省略 description、转后台结果不再伪造退出状态；TaskPilot 已有对应 ACK 与无描述测试，file-preview 的持久 bash 写入采集继续保留。Personal Workbench 的官方 skill 只覆盖安全规则，按需 CUA API 目录仍需保留，只有重复提示文案可在对等验证后缩减。四类去向见 [rc.5 能力盘点](../.agents/notes/proposed/architecture/2026-12-23-host-030-rc5-capability-review.md)。

- 2026-12-27 全量核对（`0.3.0-rc.5 → 0.4.0-rc.1`，精确标签 `42235f1263a2..a27af8b2726e`，892 个非合并提交，npm `next` 为 0.4.0-rc.1、`latest` 为 0.3.0-rc.5）：S2/S5/S7/S8/S10/S12/S13/S14/S15/S17/S19/S20/S21/S22/S23/S24/S25/S26/S27 的退役条件均未满足，无接缝或社区整包退役。S5 的新 API extractor 只输出源码证据，不提供独立 Typert 生成；S8 的 SDK 文档仍明确无 prompt-cancel；S10 的注册期校验仍不检查 `source`；S20 只有滚动布局标记而无公开滚动服务，S21 仍只取最后 step。可接入 `sessionSearch`/`searchStream`、`code.viewer`、Workspace Environment、`resumeQueue`、CUA 程序扩展、输入候选刷新/图标和 `pluginNavigation`；多目录授权与远程桌面证据需独立验收。直接迁移包括关联服务冒号键、`dsh-llm/types`、删除 Workflow/Ralph 行、Chat legacy 替代、composer overlay 新布局、Workspace 主目录与 NDJSON 流式搜索。四类去向见 [rc.1 能力盘点](../.agents/notes/proposed/architecture/2026-12-27-host-040-rc1-capability-review.md)。
