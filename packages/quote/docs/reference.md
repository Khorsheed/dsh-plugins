# @khorsheed/dsh-quote 完整参考

> 面向开发者的完整说明：选区浮层、投递目标、向菜单贡献动作的契约、兼容细节与实现原理。2026-10-26 前它是本包的 README；面向用户的简介见 [README](../README.md)。

[English](reference.en.md) | 中文

## 概览

助手回复、文件预览和文章都使用同一套社区竖向选区菜单：**引用到当前会话**、**复制**，以及在完整官方 SideChat 能力存在时的**引用到侧边对话**。引用保留我们的来源标签、公式投影和结构化 chip；侧聊只复用官方的会话分叉、历史与右侧栏。其他插件可经 `ctx.quoteActions` 注册表往菜单里加自己的动作行（见[向菜单贡献动作](#向菜单贡献动作其他插件)）。本插件不恢复社区 SideChat，也不恢复旧 `quote.addRef` 桥接。

## 特性

- **选中即出菜单**——助手回复和聊天外任意非输入区域使用同一竖向工具条；输入框、菜单自身内的选区不触发，滚动或缩放即隐藏。官方 `conversation.chat.text-interaction` 的 keyed Quote 表面由公开 `priority: -1` 遮蔽，两种加载顺序下都不会再出现一套横向胶囊；卸载本插件会恢复官方入口。
- **引用到当前会话**——选中文本在支持引用 chip 的宿主线上变成 composer 草稿里的结构化引用 chip（行内标签带来源，发送时由本插件注册的 codec 序列化回带来源标注的 `> 引用块`；无此缝的宿主或插入被拒时回退纯文本块）：空白草稿直接填入，已有内容空一行后追加——绝不覆盖、绝不发送。**点击 chip 在点击处浮出全文预览卡**（×、Esc、点外部关闭），随时核对引了什么；预览里的「删除引用」只删除草稿中的这个 chip，保留其他文字和 chip，已发送的卡片不受影响。房间会话同样生效（房间作曲器的草稿即官方输入机草稿）。
- **引用到侧边对话**——通过官方 `sidechat.fork` 创建子会话，把我们的出处和引用 chip 写入官方输入机，再打开官方右侧栏；会话与历史由官方持有，不自动发送。文件和文章也走同一路径，保留自己的出处。
- **发出后渲染为引用卡片**——发出的消息里，引用块由本插件的 `quote-block` 用户文本规则匹配，经 keyed 槽位渲染为带来源行的卡片（两种语言的署名都能匹配，卡片来源行跟随当前语言）；宿主没有 user-text 缝时保持原始文本。
- **复制**——选区文本经官方 `writeClipboard` 助手进剪贴板，带 annotation 的公式保留为 `$…$` / `$$…$$` TeX。
- **菜单行可扩展**——其他插件经 `ctx.quoteActions` 注册表注册自己的动作行（比如画布插件注册「存为画布卡片」），收到同样的 `{ text, label, sessionId }` 不透明载荷；菜单不知道任何动作把内容投递到哪里。
- **全程探测降级**——overlay 座位、当前会话和官方 SideChat 的 Remote、会话及侧栏能力逐项探测：缺席即隐藏对应功能（或整体不出现），任何组合都能正常启动。

## 选区浮层

- 根级组件挂在帧级 `shell.overlay` 座位（`ctx.slots.inject` 注册），监听应用级选区。
- 读取 `window.getSelection()` 的选中文本、包围矩形及标准 KaTeX/MathML 的 TeX annotation，不识别任何插件专属 DOM 结构。选区端点落在公式内部时扩展到完整公式；没有 annotation 时保留原纯文本。选区在 input / textarea / contenteditable 内（编辑行为，不是引用源）或在菜单自身内 → 不出现。
- 选中为空 → 不出现；滚动 / 缩放 → 隐藏（缓存的视口坐标已过期）。
- **兜底语义**：宿主改版让读取失效时，浮层安静不出现——功能缺失但零破坏（AGENTS.md last-resort 条款），每次 host 适配人工复验一次。
- 表格和代码块按纯文本引用，不做结构还原；数学公式是唯一保留语义的结构化内容。

## 内置投递动作

| 目标 | 机制 | 形态 |
| --- | --- | --- |
| 引用到当前会话 | 官方输入机：`slash/input-insert-reference` 作用域事件插入结构化引用 chip（本插件注册的 codec 在发送时序列化回引用块；缝缺席或插入被拒时回退 `setDraft` 合并纯文本）——绝不覆盖、绝不发送 | 引用 chip（回退时 `> 引用块`）+ 来源标注，进 composer 待编辑 |
| 引用到侧边对话 | 官方 `sidechat.fork` + 子会话引用 + 同一社区 chip 插入 + 官方 `sidebarRight.openResourceIn` | 官方子会话里的社区引用 chip（或纯文本回退）与出处，进 composer 待编辑 |
| 复制 | 官方 `writeClipboard` 助手 | 选区文本进剪贴板，公式保留为定界 TeX |

**官方侧边对话边界**：官方 SideChat 的 `fork` Remote 只负责在最新事件处分叉；官方自己的选区控制器并未公开。`src/client/sidechat.ts` 用公开客户端服务组合这条路径：等待子会话进入列表，带 `conversation` facet 临时 retain，经官方输入机插入我们的 chip 或纯文本回退，再释放临时引用并打开 `dsh-resource://sidechat/session/<id>`。按钮显示前同时检查 `remote.sidechat`、`sessions`、`sidebarRight` 和 `sidebarRightTabs` 是否已有对应资源，不再仅凭 Remote 命名空间猜测可用性。Host 侧没有新增 Remote，也没有社区会话存储。

**来源标签**：同一规则覆盖会话消息与聊天外选区。内容自己声明的出处优先——选区外层元素带 `data-quote-source`（文件预览写文件名、灵感空间写文章名）就用它；同一元素再带 `data-quote-ref`（绝对路径、链接）时，发给模型的署名行附上这个位置（`—— 引用自「README.md」（/abs/path/README.md）`），chip 上仍只显示短名字，点 chip 的预览卡底部列出位置。没有声明出处的选区（对话本身）回退为当前会话显示标题：chip、预览标题和模型署名都使用它；会话标题也不存在时才显示正文摘录，模型收到不带出处的引用块（`—— 引用`），发出后的卡片只显示正文。侧聊使用同一个 block 和 chipLabel。

**降级矩阵**：无当前会话 → 两个引用项都隐藏（只剩复制）；官方 Remote、会话、右侧栏或侧栏 tab 类型任一缺席 → 「引用到侧边对话」隐藏；子智能体或侧聊自身作为主会话时也不显示，与官方限制一致。

## 向菜单贡献动作（其他插件）

菜单行是可扩展的：本插件的浏览器半在 apply 最顶部 `ctx.provide` 一个动作注册表 **`ctx.quoteActions`**（ui-shortcuts 的 `ctx.shortcuts` 先例），任何插件都可以往选区菜单里注册自己的动作行——比如画布注册「存为画布卡片」：

```ts
// 仓内消费方：ctx.get 探测 + 结构镜像 + 在 manifest 的 dsh.references 声明
// '@khorsheed/dsh-quote'（数据引用，非依赖）；仓外 npm 消费者可以直接
// import 类型（'@khorsheed/dsh-quote/client' 导出 QuoteActionContribution 等）。
const registry = ctx.get('quoteActions')
if (registry !== undefined) {
  ctx.effect(() => registry.registerAction({
    id: 'my-plugin.save',                              // 约定 <plugin>.<action>；重复 id 注册即抛错
    label: () => t('menu.save'),                       // 每次菜单打开重新求值——闭上你自己的 locale 面
    // icon: <MyIcon />,                               // 可选；缺省由菜单补一个通用图标
    available: target => target.sessionId !== undefined, // 可选显隐闸；每次打开重新求值
    run: (target) => { void save(target.text) },        // 菜单先关闭再执行
  }), 'my-plugin: quote action')
}
```

- **target 是不透明载荷**：`{ text, label, sessionId, ref? }`——选中文本（公式为定界 TeX）、best-effort 来源标签（内容声明的出处，否则当前会话显示名，否则引用摘录）、位置（内容声明了 `data-quote-ref` 时才有）、当前会话 id（无当前会话时为 `undefined`，动作要自己经 `available` 隐藏）。注册表不知道任何动作把内容投递到哪里，正如本插件不知道任何引用来源的类型。
- **顺序**：内置动作按「引用到当前会话 / 引用到侧边对话 / 复制」排列（侧聊不可用时隐藏），贡献行按注册顺序追加在后。
- **降级**：quote 缺席 → 探测落空、动作永不出现（静默，不要 inject 本服务）；你的插件缺席 → 它的行不出现。两侧都不炸。
- **时序**：注册发生在 boot 期；apply 时探测不到就说明 quote 未装或晚于你的插件加载——按降级处理即可。
- **健壮性**：贡献的 `label` / `available` / `run` 抛错只进日志——label 降级为 id、available 降级为隐藏、run 静默，绝不拖垮菜单。
- 契约全文见 `src/client/registry.ts`。

## Compatibility

- npm 发布线（`@deepseek-ai/dsh@0.1.5-rc.1`）：✅ 社区引用能力完整——`shell.overlay` 座位（ui-layout 帧）与会话输入机（`conversation.input.for`）在该线均在，`minHost` 钉在 0.1.5-rc.1；官方 SideChat 的有无不影响这些能力。
- 当前适配线：✅（verifiedHost: 0.3.0-alpha.1）——社区竖向 Quote 与官方 SideChat 后端的组合在本线验证。
- **座位探测降级**：可见表面走 `ctx.slots.inject` 注册——宿主不声明 overlay 座位时浮层整体静默缺席，不影响启动；headless profile 没有浏览器消费者，本插件在那里不贡献任何东西。Host 入口只是让安装与客户端发现可见的空 UI 插件，不挂载 Remote。
- **Chat 使用社区竖向引用入口**：`conversation.chat.text-interaction` 的官方 keyed Quote 由 `priority: -1` 遮蔽，两种加载顺序都只剩社区浮层，卸载即恢复官方入口。不再排除官方 `data-text-interaction-source`，也不向 `conversation.chat.selection-actions` 添加第二套动作。没有该 keyed 座位的旧宿主继续使用同一浮层。
- **选区读取是 last-resort DOM anchor**：读取 `window.getSelection()` 的文本、矩形及标准公式 annotation；读取本身抛错时按「安静消失」兜底，绝不拖垮启动。
- **侧边对话由官方独立提供**：未发布过的社区 `@khorsheed/dsh-sidechat` 和旧 `quote.addRef` / `openWith` 桥接均已退役，不维护新旧两套会话实现。官方实验 SideChat 需另行安装，本包只通过公开 Remote、会话、输入机及侧栏服务组合，不挂载或强制依赖它；完整能力缺席时社区侧聊行隐藏。文件和文章可以通过自己的出处进入官方侧聊，但不恢复退役包的通用 prompt、工具或画布契约。
- **引用 chip 是探测降级**：`ctx.inputTriggers` 服务缺席（codec 无载体）或插入被宿主拒绝（旧宿主无监听、草稿修订号竞争、相位锁定）→ 自动回退纯文本 `> 引用块`，行为与旧版一致；`minHost` 不动。
- **发出后的引用卡片**：`uiConversation.userText` 注册表与 `conversation.user.text.node` keyed 槽位同在 0.2.x 线；缺缝的旧宿主上消息保持原始 wire 文本（纯 `> ` 引用块），不影响发送。
- **房间会话**：房间插件的作曲器草稿即官方输入机草稿（2026-10 起），引用直接落在房间输入框——chip 在房间 textarea 投影为其文本形态，编辑即摊平（刻意降级）；旧版房间插件下引用写进不可见的官方草稿（看似没反应），升级房间插件即修复。

## 已知限制

- **DOM anchor 的脆弱性**：宿主改版可能让浮层判定失效——兜底是安静消失；上游 seam（选区动作位）才是正解，已起草上游提案（`docs/upstream-proposals/2026-09-16-selection-actions.md`），落地后本路径按区域退役。
- **引用是文本快照**：公式以 TeX 保存并在卡片中渲染，其他结构不保留；不回链原文位置（v1 无锚点 seam），来源粒度由内容声明决定，未声明时只到当前会话。
- **输入框内选区不触发**（避免和编辑行为打架）；代码块/表格选区按纯文本处理；滚动或缩放时浮层隐藏而不是跟随（v1 从简）。
- **菜单不含键盘导航**：浮层是不占焦点的工具条（`role="toolbar"`），键盘流留待 M2 随上游 seam 一起评估。
- **chip 是整块的**：引用正文在 composer 里不可逐字编辑（纯文本回退路径可以），可经预览里的「删除引用」或退格整块删除；宿主 `openReference` 不带 occurrenceId，同一 ref 出现多次时预览删除会拒绝，避免误删，可改用退格。卸载本插件后草稿里残留的 chip 按宿主设计阻塞发送（删掉该 chip 即恢复，不会静默丢文本）。
- **房间里的 chip 摊平**：房间作曲器是纯 textarea，chip 投影为其剪贴板文本，一旦编辑即摊平为纯文本。

## 工作原理

**选区 seam（可注入）**：`src/client/selection.ts` 把「应用级选区 → 快照」收敛成一个 `SelectionSource` 小接口——真实实现监听 `selectionchange`（拖拽中挂起、mouseup 即时评估、键盘路径 120ms 防抖）与 scroll/resize（隐藏）；组件测试用手动 source 驱动，从不触碰真实 `window.getSelection()`。公式投影克隆选区、扩展公式端点、以 TeX annotation 替换 KaTeX/MathML 节点，再用隐藏容器的 `innerText` 保留浏览器原有的换行序列化；活选区和原 DOM 不变，没有 annotation 时回退 `selection.toString()`。

**消费语义**：动作发生在捕获的快照上，与活选区无竞态。动作后菜单关闭；点击自身 mouseup 会让 source 重报同一选区，这一声「回声」被消费标记忽略，下一个不同选区正常唤起。

**路由：当前会话**：`formatQuoteBlock`（每行 `> ` 前缀 + 块尾来源标注行）是先行的文本形态。有引用缝的宿主上，插入走 `slash/input-insert-reference` 作用域 bail 事件：chip 的 `ref` 编码完整剪贴板文本（含空行前缀），codec 的 `serialize`/`clipboardText` 都解码同一份载荷，模型收到的与用户看到的逐字一致；span 坐标用 detect 投影（已有 chip 折叠为单字符），草稿修订号 CAS 被拒时重读快照重试一次。缝缺席或两度被拒时回退 `mergedQuoteDraft` 纯文本合并——空白草稿直接填入，已有草稿空一行后追加，绝不覆盖用户正在输入的内容（message-tools backfill 先例）。

**发出后的卡片**：`quote-block` 用户文本规则（`src/client/usertext.ts`）按行首锚点匹配 `> ` 行串 + 双语署名行，payload 只带 `{ label, text }` 纯 JSON；keyed 渲染器（`QuoteTextNode`）去掉 wire 前缀、按当前语言重渲染来源行。`QuoteMathText` 只识别公式定界符并用 KaTeX MathML 渲染，其他字符和换行原样保留，卡片仍是有效行内内容。规则顺序 20 排在官方内置之后，与 @ 会话引用无同起点竞争。

**chip 点击预览**：chip 的单击走宿主 `openReference` 手势（`reference-activation`：折叠选区、左键、非双击才路由），本插件的触发源解码 ref、把全文推给 `shell.overlay` 上的预览卡；预览卡锚定点击位置（`openReference` 不带坐标，apply 里 capture 相位的 pointerdown 记录供其锚定），无坐标时居中于 composer 上方。预览与已发送卡片共用 `QuoteMathText`。ref 载荷自含 `{ text, label }`，旧格式（无 label）照解。

**删除草稿 chip**：预览删除回调携带 `openReference` 的 sessionId 与 ref，在对应输入机快照里找唯一的 quote occurrence；把目标及前序 chip 从 clipboard 坐标换算成 detect 坐标后，走 `slash/input-insert-text` 以空文本替换目标的单字符 span，草稿修订号 CAS 被拒时重读重试一次。它不调用 `setDraft`，所以其他文字和 chip 都保留；目标缺失、同 ref 重复、旧宿主缺少 occurrence 元数据或宿主拒绝时不改草稿，成功才关闭预览并聚焦 composer。

**路由：官方侧边对话**：`officialSideChatAvailable` 同时检查官方 Remote、会话服务、右侧栏和已注册的 Sidechat tab 类型，并排除 subagent/side 来源。`openOfficialSideChat` 调用 `sidechat.fork`，等待子会话入列，以 `connection: false` 和 `conversation` facet 临时 retain，把与「引用到当前会话」相同的 block 和 chipLabel 交给 `insertQuoteIntoScope`，再通过 `sidebarRight.openResourceIn` 打开官方资源。临时引用在官方 tab 接管后立即释放；插件卸载通过 AbortController 停止等待。该组合层没有 Host Remote，也不持有任何会话或 pending refs。

**动作注册表**：`ctx.quoteActions`（`src/client/registry.ts`）在 client apply 最顶部 provide；注册即追加、dispose 即移除，菜单经 `useSyncExternalStore` 订阅，热增删同帧反映。`list()` 的引用在两次变更间保持稳定，直接充当 getSnapshot。

**主会话判定（跨宿主形状）**：宿主 0.1.6-alpha.2 起 `SessionListState.current` 退役，主视图会话改由每个 summary 的 `retainedBy.mainView` 计数表达；菜单先探计数、再回退旧字段，npm 线与源码线共用同一份代码。

**身份同名**：cordis 行 id `quote` 与 `clientBundle('@khorsheed/dsh-quote')` 同名。

**导出**：`/client` 导出插件本体（`apply`/`inject`）、`SelectionQuoteMenu`、`QuoteActionRegistryRuntime` 与注册表/选区 seam 的类型；Host 入口是纯 UI 插件的空 `apply`，`/types` 子路径提供引用文本与 chip 辅助类型，不再导出 Remote。
