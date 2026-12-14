# @khorsheed/dsh-room 完整参考

> 面向开发者的完整说明：功能细节、安装与配置、接入接口、兼容性与内部结构。2026-10-26 前它是本包的 README；面向用户的简介见 [README](../README.md)。

[English](reference.en.md) | 中文

一个会话，一整队 agent——把 DSH、Kimi、Codex、Claude Code 邀请进来，@ 名字派活；协调者拆目标、成员交证据，验收还是人说了算。

让多个 agent 干同一件事，过去只能在几个窗口之间复制粘贴，或者靠一次性的子代理调用——返回即遗忘。Room 把会话本身变成共享的协作场所：邀请第一位成员，当前会话就升级为 Room，原生 DSH agent 入座初始协调者；每位成员跨轮次、跨重启都保留自己的原生会话。

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/room-1.png" width="640" alt="一个进行中的 Room:聊天流里的成员回执与运行行,输入框上方展开的 @ 成员菜单">

## 特性

- **任务页**——你的一条消息加上它引发的所有派活（成员再派出去的也算）就是一个任务。输入框上方只留一个胶囊：「● N 个任务进行中」，有要你处理的（等你放行的消息、审批、提问）时多一个琥珀色「⚠ N 件需要处理」；点开是右侧栏的任务页：顶部是房间目标，按进行中 / 需要处理 / 已完成 / 全部筛选，每个任务能看到你说过的话（补充的话是谁归进来的）、子任务树（谁派给谁、各自排队与执行用时、token）、成员泳道时间线，以及所属的正式目标。可以就地确认后停止整个任务，也可以单独停一个子任务。任务页不放输入框：「追问」和「＋ 新任务」都会在主输入框带上「任务 N」/「新任务」标签，发出的消息就归到那里；删掉标签则交给 dsh 判断（装了 `typesafe` 时决策模型给建议）。原来的任务板、`room_task` 工具和单独的计划页已下掉。
- **邀请即升级**——没有单独的「创建房间」步骤：在任意会话里邀请第一位成员，它就变成 Room；原生 DSH agent 入座初始协调者（新 Room 命名为 `dsh`，已有 Room 保留日志里记录的寻址名）。
- **@ 寻址与并行派发**——开头的 `@name` 指向已有成员，多个名字并行派发；从补全菜单选中的提及即使位于句中也明确寻址，手写在正文里的提及则不算（菜单永不创建成员）。同一成员的轮次共用一条队列，不同成员并发执行；请求带持久化身份，重试不会重复已接受的工作。
- **Queue 与正式消息分开**——成员忙时，人类消息只在输入框上方的 Queue 显示，保留编辑、删除、插话三个操作，不在时间线里提前放气泡；第一次准入或插话成功时才把原文写入会话。队首准入时，同任务的通知和回报可以合并成一轮；连续的人类同任务补充由 `queue-batching` 决策模型判断一次，失败或消息在判断期间变化就保持逐条。每条原文、附件、顺序和投递关联都保留，不生成摘要替代它们。
- **协调者交接**——任何准备好的成员（DSH、Codex、Claude Code、Kimi）都可以在成员页「设为协调者」；交接记录携带目标、计划状态、未结任务和最近上下文。协调者运行中时，必须等当前轮次落定才能替换。
- **后台委派、回报自动对账**——普通聊天不必建立正式计划：协调者用 `room_message` 派发小型后台任务，在轮次边界自动收到带关联标识的成果回报。成员之间也可以自由互发消息（`member_message` / `room_message`）：派活的最终回复会带着消息编号回报给发送人；`notify` 只是知会。回答末尾写的 `@name` 只是普通文本。
- **协作设置**——成员页可以设置成员间消息先等你确认；一条消息链（含回报）到跳数上限（默认 10）就停下问你是否继续；还可以暂停房间（agent 发出的消息先排队，恢复后按顺序投递）。
- **回报在合适的时候交给协调者**——成员的结果要么立刻交给等它的人，要么先放进对方收件箱，等更多结果再一起交；装了可选的 `typesafe` 服务时，由决策模型根据派活时写的 `note`、你等了多久和这一批的进度决定时机（失败、最后一个结果、没有模型时一律立刻交）。攒着的回报不会丢，房间里有一行虚线提示和「现在交给」按钮；回报会提醒协调者你已经看过原话，不要复述。
- **团队视图**——成员页的「团队」按钮在右侧栏打开房间的组织关系：你 → 协调者 → 成员，每个成员挂在给它派活最多的人下面；连线画成主干加分支，节点上方的小标签写着收到几次派活、回报几次、知会几次，节点上还有轮数、耗时、token 和当前在做的事，展开可看它收到的每条消息。侧栏窄时是缩进树，拖宽后画成关系图；卡片上的「在团队中定位」直接跳到该成员。
- **带 preset 的原生 dsh 成员**——除了外部 CLI，还可以邀请原生 dsh 成员：在本宿主里开一个独立的 dsh 会话，组合你选的宿主 agent preset（标准、评测、画布……），带上该 preset 的全部插件能力。它像其他成员一样加入房间，以自己的身份使用 room 工具；preset 邀请后锁定。
- **耐久目标计划与证据验收**——较大工作建立正式目标：阶段、层级任务、依赖、执行尝试、提交的证据，以及明确的验收或返工。生成结束不等于验收通过；前置任务验收后，后续任务才有资格执行。预算约束整个目标的并发数、总执行次数、每项任务执行次数和目标推进时长（不含暂停时间）；暂停、继续、调整预算、取消与完成都是人的指令。被重启打断的尝试关掉、记为「被重启打断」，不计入执行次数；目标开一次新尝试，简报里写明上一次被打断、先核对再做完，成员照常提交证据、协调者照常验收。「重启后自动继续」开着时目标不停，关着或被拦住时目标暂停，输入框上方「全部继续」恢复。
- **成员保留原生会话**——成员页记录名称、provider、角色、工作目录覆盖（留空继承 Room 目录）、有效配置与会话入口；面包屑与任务入口能进入成员自己的会话，查看工具、耗时与 token 用量。邀请与编辑的目录字段在主表单，可搜索宿主已有 Workspace；浏览目录默认隐藏隐藏目录，可切换显示并筛选当前层子目录。Room 原生会话自己的统计不是所有成员消耗的总和；底部成员用量则把原生 DSH 与 CLI 成员合并列出。
- **成员的模式工具状态**——编辑成员窗口在 Provider / 模式下面多一行「模式工具」，只数该成员**当前进程**实际拿到的模式工具（房间协作工具一直可用、CLI 自带工具不在此列，展开里一句带过）；没有模式的成员不显示这一行。正常时一行 `游戏开发 5 ✓`，「查看」展开工具名、一句说明、灰色「重新载入」和上次载入时间；缺工具时整行变琥珀色、按钮就在行尾，下面一句说明什么时候、缺了什么，缺的工具用虚线标出；从没上报过的进程显示中性的「未上报」，不当成坏了。成员空闲时点「重新载入」立刻换一个新进程，接着同一个 CLI 会话（不跑一轮、不调模型），结果原地显示；运行中按钮变成「结束后重新载入」，这一轮结束后马上换，绝不打断这一轮——不点也行，下一轮开始前的自愈同样会处理。房间里只在两种情况出一行琥珀色虚线提示：某个成员在这一轮开始前被自动重新载入了，或者重新载入后还是取不到（带「编辑成员」入口，就地打开编辑窗口）；正常情况不出任何提示。提示是房间事件 `room/member-tools`，由 local-agent 经可选的 `noteMemberTools` 通知房间。
- **在协作间里恢复卡住的成员**——成员需要你处理时，编辑成员窗口在「模式工具」下面多一块提示，不用离开协作间：上次启动没有成功时，用平常话写出原因，旁边是「对账并重试」（先核对成员的实际状态再清掉失败；之后的消息照常送达，没成功的那一条不会自动重发）；模型设置没有生效时同样可以重试。「立即载入」「重新载入」遇到上次启动失败的成员会先对账并重试再载入，还是不行就原地显示新的原因。这些都读 local-agent 的 `memberConfiguration`、`memberInbox`，写 `retryMemberConfiguration`、`controlMemberInbox`（均为可选探测）；没装 local-agent 时这一块不出现。
- **共享模型/强度控制**——协调者与成员输入栏共用同一套 core 模型/effort 控制；邀请成员时的模型控件也带该模型的强度行（留空 = 跟随 harness 默认，首次派发在 spawn 时绑定）。运行中选择新配置会排到下一完整轮次（工具续跑沿用本轮配置），冻结的评测成员拒绝变更。原生 DSH 主会话仍使用宿主模型选择器及其语义——它不是 local-agent 成员控制器。
- **实时输出与定向停止**——成员把原生正文与推理增量同时呈现在自己的会话和 Room 中；最终消息与工具记录仍是权威内容。定向停止只中断该成员，非空部分输出带明确的停止/失败标记、耗时与会话入口保留；长回答可从紧凑预览展开。
- **按成员压缩上下文（`/compact`）**——`@名字 /compact`（或对外部协调者直接发 `/compact`）压缩该成员的上下文而不是给它派活，留下一行记录：压缩前 → 压缩后的 token 数、压缩本身的用量，以及 CLI 给出的摘要。这一行只读该成员在这一轮写下的记录；CLI 不报告压缩数据的成员（目前是 Claude Code 和 DSH 成员）会明确写「该成员不报告压缩数据」，而不是显示「已压缩」却没有数字。
- **入口随 preset 授权显隐、失败放行**——「邀请 agent」chip 与「成员」tab 只在当前会话的 preset 组合授予 `@khorsheed/dsh-room/tool` 行时出现；读不到组合时保持可见（fail-open）；已是 Room 的会话始终保留界面。注册/注销的切换延后到下一帧生效（requestAnimationFrame），不在会话切换的同步刷新里改注册——避开宿主 ui-conversation `refreshViews` 对已释放会话的滞留绑定抛 uncaught 的窗口期（上游修复提案 docs/upstream-proposals/2026-10-20-refreshviews-stale-binding-robustness.md）。

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/room-invite.png" width="640" alt="成员标签页：空态的「把会话变成多 agent 协作间」与会话头部的「邀请 agent」入口">

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/room-2.png" width="640" alt="成员页：成员卡片（名称、provider、角色、模型）与「设为协调者」操作">

## 安装

```sh
dsh plugin --profile web add @khorsheed/dsh-room
```

本包自行挂载 loader 行与浏览器贡献；重启 web 实例后生效。需要外部 CLI 成员时，同时安装 local-agent core 和所需 provider——没有它们，Room 仍可与原生 DSH 协调者正常协作。面向模型的工具（`room_invite` / `room_message` / `room_read` / `room_plan`）0.2.0 起随本包自带：工具行是包内 `./tool` 组合入口，由 agent preset 按会话授予（preset 组合里引 `@khorsheed/dsh-room/tool`，行 id `room-tool`；0.1.x 的独立伴生包 `@khorsheed/dsh-room-tool` 已退役）。

```sh
dsh plugin --profile web remove @khorsheed/dsh-room
```

卸载移除本插件的全部界面；已持久化的 Room 日志保留在各自会话日志中。

## Compatibility

- npm 发布线（`@deepseek-ai/dsh@0.2.0-rc.1` 起）：✅ 支持、带一处设计内降级——`minHost` 钉在 0.2.0-rc.1（2026-11-02 起，面向 0.1.x 宿主的兼容分支已移除）。外部成员依赖 local-agent 家族（core + provider），该家族尚未发布到 npm：缺失时成员准备、共享模型/强度控制与认证成员工具返回不可用，原生 DSH Room 功能保持完整。候选 tarball 在 npm 宿主上的全新安装与升级检查通过，旧 Room 状态得到保留。
- 源码线（deepseek-harness master）：✅（verifiedHost: 0.2.2-rc.5）——对 rc.5 的 64 个测试文件、753 项测试及包构建全部通过，包含经真实 local-agent core 的恢复路径。中断 authority 接受 rc.2 的裸 user 形态，同时以结构字段保留旧宿主需要的 parent id。由于 rc.2 随官方包发布源码，Room 会向源码导入与根导出两份事件目录实例注册词汇；旧宿主降级仍保留。本次源码验证不代表重新部署生产，也不关闭下述 Codex/Claude 与完整 P95 验收缺口。
- 早期兼容记录（0.2.1-rc.1）：host-021 波对 0.2.1-rc.1 树全量 build+test 绿（含 3080 生产部署验收）。Session V4 适配把主 agent followup 的 source 改为生产者归属 kind `room`（V4 原生准入在落盘写入时拒收退役的 `kind: 'plugin'` 包装），读侧兼认 `room` 与 `plugin:@khorsheed/dsh-room`（V3→V4 迁移形态——V3 文件先经官方迁移才被读到）。`conversation.chat.node` rc.1 契约复验通过（5 个 room 渲染器均不触 hookContext 与 disclosure 工厂）。DSH/Kimi 协调者、委派、两阶段验收与中断恢复已端到端实测——见[验收记录](../../../docs/acceptance/room-coordinator-2026-09-19.md)。

## 已知限制

- **外部成员依赖 local-agent 家族**——家族发布并安装之前，CLI 成员准备、共享控制与认证成员工具降级为不可用（邀请时返回结构化 `local-agent-unavailable`，派发落 `failed` 运行记录）；原生 DSH 成员不受影响。
- **Codex/Claude 运行验收仍待完成**——DSH 与 Kimi 成员已端到端实测；Codex/Claude 认证运行尚未验收，完整 P95 流式门槛也未关闭——通道间隔本身证明不了 P95 延迟。
- **已持久化的 Room 需要保持挂载本插件**——`room/*` 事件词汇表由插件注册进会话事件目录（等待官方注册 API 的临时 seam），未挂载的构建按设计拒读该日志。
- **成员标识与操作样式复用宿主视觉**——跟随宿主 chrome，上游视觉变化时需要跟进复验。
- **跨宿主绘制测量假设同钟**——本地诊断假设共享时钟；远程宿主的测量需要对齐时钟。
- **模型回答成功不能排除存储故障**——持久化失败以诊断形式呈现。

## 实现原理

<details>
<summary>内部结构（点击展开）</summary>

**架构。** 宿主半部分是 `RoomService`——一个 Typert Remote 服务（以 `room` 提供），掌管升级、名册管理、人类 @ 入口、通知闸门、任务归属与运行取消；派发记录与首个任务由 `DispatchEngine` 执行，耐久目标由 `PlanService` 负责（每个房间一条串行写者）。房间的全部状态就是会话的 `room/*` 自定义事件日志——纯日志事件：持久化与重载回放免费获得，模型永远看不到，未挂载本插件的宿主也能安全回放该会话。每次读取把日志经纯函数回放折出状态，每次写入追加并落盘。冷读取（`isRoom`/`getState`）经持久化检视回答，不唤醒 agent；对冷房间的写入先按日志记录的 preset 冷恢复 agent。`agent/pre-step` 守卫防止过期的客户端或其他输入面在外部协调者背后唤醒 DSH 模型：原生轮次必须携带明确的 room 来源派发，用户输入改走房间入口路由，无法无损转发时直接拒绝。

**事件词汇 seam。** 插件在 apply 时把 `room/*` 类型注册进会话持久化的事件目录。注册必须落在工具链的模块实例里——profile 安装的插件否则会解析出第二份目录副本，重启后读路径会拒读 room 日志——因此 specifier 在运行时拼出并解析，顶层 await 让插件加载器阻塞 boot 直到注册完成。这是等待官方事件注册 API 的临时 seam。

**客户端。** 浏览器半经 `ctx.remote.$mount` 挂载生成的 Remote，注册 zh/en 词典，并驱动客户端 `RoomStore`。槽位条目：会话头部「邀请 agent」动作（`conversation.session.header.actions`，order 30）、「成员」`conversation.view` tab（order 20；隐藏发生在注册层——隐藏的 tab 是注销而非空体）、`conversation.composer` 接管（priority -10：只认领缓存判定为 Room 的会话，对挂起的审批交互让位；任务胶囊与统计行由它自行渲染，因为它们的官方座位随被藏起的回退树一起消失），右侧栏的「任务」与「团队」两页（`sidebar.right.pane.tab`），以及五个 `conversation.chat.node` 渲染器（`room-speech` / `room-run` / `room-event` / `room-relay` / `room-inbox`）。

**工具行（M4' 拆分，0.2.0 回并）。** core 不在 profile 根注册任何面向模型的工具：`room_invite` / `room_message` / `room_read` / `room_plan` 的工厂留在内部模块 `./tool-definition.ts`（不进 exports 面）且不带 origin 标签；可挂载行是本包的 `./tool` 组合入口（`name` / `inject = ['room']` / `apply`，零 `ctx.provide`——preset 挂载面的 isolate-realm 规则只拒服务行，工具行可裸放 preset），由各 agent preset 的 `agent.cordis.yml` 按名引用（`name: '@khorsheed/dsh-room/tool'`，行 id `room-tool`），按会话授予并打上归本包的 origin 标签。0.1.x 时该行是独立伴生包 `@khorsheed/dsh-room-tool`，0.2.0 起回并（canvas `./agent` 先例），旧 npm 名退役。`room_invite` 与 `room_message` 会把调用所在会话升级为 Room。`room_invite` 接受可选的 `model` 与 `effort`，与邀请对话框共用同一条日志和成员准备链路；省略时跟随 provider 的默认模型与推理强度。原来的 `room_task` 任务板工具已下掉：派活就是 `room_message`，每次派活都归到某个任务下。外部成员经认证家族桥（`receiveMemberCommand`）使用 `room_read` / `room_invite` / `room_message` / `room_plan`——房间与调用者身份由宿主持有，绝不出现在工具参数里。

**家族耦合。** 与 local-agent 家族唯一的耦合是探测式门面——`ctx.get('localAgent')` 加方法存在性鸭子类型判断，类型仅作 type-only 导入、编译期漂移检查。门面缺席时 CLI 成员降级（邀请返回结构化 `local-agent-unavailable`，派发落 `failed` 运行记录），绝不影响 boot。通知闸门的 `receiveMemberMessage` 由家族桥鸭子调用，跨无类型包边界做运行时校验。

**用量不在房间里存（批 5 S6）。** 房间不再把成员一轮的用量抄进 `room/execution-metadata`（新写入只带观测到的 `model`/`effort`），`room/member-compacted` 也不再抄压缩前后大小与压缩用量。`getState` 对带 `executionId` 的运行调用核心的只读 `readExecution`，把结果作为 `reading` 挂在该运行上（每次读时计算，从不写日志）。回复下的用量：CLI 自报了整轮合计（claude-code、codex）就显示它，逐次调用之和与它相差超过 1%（至少 50 tok）时在该轮旁加一句轻提示，如「逐次合计比 CLI 报告少 1.2K，可能有未记录的内部调用」；没有 CLI 合计（kimi、dsh）就显示逐次之和。压缩行的数字读该运行的压缩事实；压缩用量在明细中单独列出，并与普通逐次用量一起参与 CLI 总量对账，避免把已记录压缩误报为内部调用缺口。CLI 成员统计、任务行与团队页按每轮显示的同一个数相加；底部成员用量还把原生 DSH 的宿主 `sessionStats` / `tokenUsage` 投影合成一行，不把投影再写进执行记录，外部协调者在场也保留。原生行另从 `RoomModelDirectory.current` 取当前模型，从 `contextPressure` 取当前上下文占用；它们是当前值，不把累计用量误当上下文。S6 之前的运行与压缩行照旧显示当时存下的数，新旧不混算。没有 local-agent 或核心不带 `readExecution` 时静默降级：新运行不显示用量。决策模型调用的用量仍只在 `room/decision` 上。

**排队交给 local-agent（批 5 S7），重启恢复只有一条规则（2026-11-09）。** CLI 成员的派活直接交给核心的执行账本排队，房间不再自己排。被重启打断的一轮关掉，记为「被重启打断」（核心行 `cancelled` + `interrupted`，房间投递与运行卡片 `cancelled` + `endedBy`，都是已有记录上的可选字段）：不是失败、不是未知，不挡任何后续工作，也不给派活人发任何中间消息。接着做是新的一轮，成员先核对已经做完的部分——房间自动继续和人按「全部继续」是同一个动作，人发给它的第一条消息、协调者派的活、跨房间求助也算继续；接着做的那一轮结束后，派活人收到一条正常的回报。每一次新的续跑轮都有自己最多一次的自动继续机会，因此短时间内连续重启不会把成员丢给人工；陈旧轮次、发起这次重启的成员、暂停的队列或房间仍由人决定。多次续跑沿 `continues` 回到最初可报告的投递，发送人不会在中途断链。核心已经结算而房间错过直播结算时，恢复会从成员该执行的显式 turn 范围补写同一条 `room/speech`，不会重跑执行，也不会拿其他轮次的回复。排在被打断那轮后面的消息等它被继续（或被「停止」）再进入准入；原文与顺序始终保留，准入时可按同任务规则或 `queue-batching` 判断合并为一轮，不再逐条强制各跑一轮。人只有「停止」：不再继续，派活人收到一句「被重启打断，已停止」。旧日志里的「待对账」「按没做完处理」「被取代」读出来都是「被重启打断」（看数据，不看日期）；排着的旧「结果不确定」回报不再送达。

**模型体验。** 成员收到的第一条消息以一段房间简报开头——它的名字和公开职责、它自己的指令、房间目标、其他成员（只列公开职责）以及工具约定（`member_message` / `room_message`、`room_read`）；之后的消息只带此后的变化（指令改动、一行行房间变动），不再重发名册和目标，任何成员都看不到别人的指令。刻意不做黑板折叠——成员提示词从不消费房间的运行日志（speech/dispatch 事件只为 UI 投影与回放落日志）。面向模型的工具随会话 preset 授予到达，由本包的 `./tool` 行打标。

**外部 CLI 房间的撤回恢复。** 成员回复记录在 `room/speech`，不是原生 `assistant/message`，因此 message-tools 单独恢复时只能放回用户气泡。现在它恢复用户消息后，room 会在恢复事件发布完成后追加对应回复的纯展示副本（宿主禁止在事件发布中重入追加）。副本保留成员身份与原文，携带 `restoredFrom` 和「已恢复」标记，不携带问题偏移与续跑语义；不会新增派发、执行、汇报或问题卡片。再次撤回、恢复会生成新的展示副本。

**身份同名。** cordis 行 id `room`（`cordis.patch.yml`）= `clientBundle('@khorsheed/dsh-room')`（`tsdown.config.ts`）。导出：`.` 宿主服务、`/client`（插件 `apply`/`inject` 与 `RoomRemote` 类型）、`/tool` 按会话授予的模型工具行、`/types`、`/typert`、`/remote`。

</details>

## 开发

隶属 [dsh-plugins](https://github.com/Khorsheed/dsh-plugins) monorepo（`packages/room`）。问题与贡献请移步该仓库。

## 变更记录

见 [CHANGELOG.md](../CHANGELOG.md)。
