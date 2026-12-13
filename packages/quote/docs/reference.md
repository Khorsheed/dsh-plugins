# @khorsheed/dsh-quote 完整参考

> 面向开发者的完整说明：选区浮层、投递目标、向菜单贡献动作的契约、兼容细节与实现原理。2026-10-26 前它是本包的 README；面向用户的简介见 [README](../README.md)。

[English](reference.en.md) | 中文

## 概览

想把助手回复里的一段话、文件预览里的一段内容拿来追问，以前只能手动复制、切换、粘贴。这个插件在聊天外选区旁浮出动作菜单：**引用到当前会话**（选中文本作为带来源标注的引用块进 composer，待编辑，绝不替你发送）和**复制**；其他插件可经 `ctx.quoteActions` 注册表往菜单里加自己的动作行（见[向菜单贡献动作](#向菜单贡献动作其他插件)）。主会话消息选区由官方 Quote 负责；另行安装官方实验 SideChat 后，其原生动作会创建带引用的侧边对话。本插件只在那里追加**复制**，不再提供第二套侧边会话或旧引用桥接。

## 特性

- **选中即出菜单**——聊天外的任意非输入区域选中文本，选区旁浮出小工具条；输入框、菜单自身内的选区不触发，滚动或缩放即隐藏。会话内官方 `data-text-interaction-source` 区域由官方 Quote 处理；本插件在官方 `conversation.chat.selection-actions` 上只追加复制，官方 SideChat 的选区动作保持不变。
- **引用到当前会话**——选中文本在支持引用 chip 的宿主线上变成 composer 草稿里的结构化引用 chip（行内标签带来源，发送时由本插件注册的 codec 序列化回带来源标注的 `> 引用块`；无此缝的宿主或插入被拒时回退纯文本块）：空白草稿直接填入，已有内容空一行后追加——绝不覆盖、绝不发送。**点击 chip 在点击处浮出全文预览卡**（×、Esc、点外部关闭），随时核对引了什么；预览里的「删除引用」只删除草稿中的这个 chip，保留其他文字和 chip，已发送的卡片不受影响。房间会话同样生效（房间作曲器的草稿即官方输入机草稿）。
- **发出后渲染为引用卡片**——发出的消息里，引用块由本插件的 `quote-block` 用户文本规则匹配，经 keyed 槽位渲染为带来源行的卡片（两种语言的署名都能匹配，卡片来源行跟随当前语言）；宿主没有 user-text 缝时保持原始文本。
- **复制**——选区文本经官方 `writeClipboard` 助手进剪贴板，带 annotation 的公式保留为 `$…$` / `$$…$$` TeX。
- **菜单行可扩展**——其他插件经 `ctx.quoteActions` 注册表注册自己的动作行（比如画布插件注册「存为画布卡片」），收到同样的 `{ text, label, sessionId }` 不透明载荷；菜单不知道任何动作把内容投递到哪里。
- **全程探测降级**——overlay 座位、当前会话和客户端能力逐项探测：缺席即隐藏对应功能（或整体不出现），任何组合都能正常启动。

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
| 复制 | 官方 `writeClipboard` 助手 | 选区文本进剪贴板，公式保留为定界 TeX |

**官方侧边对话边界**：宿主 0.3.0-alpha.1 的官方实验 SideChat 在主会话消息选区菜单注册自己的动作。它通过 `sidechat.fork` 在最新事件处创建子会话，经官方输入机把选中文本作为引用块预填到子会话 composer，再打开官方右侧栏 tab；不自动发送。该路径不经过本包，也不需要本包的 Remote、引用格式或会话存储。文件、文章等聊天外选区不在官方这条入口的覆盖范围内，本包不为它们伪装一个侧聊动作。

**来源标签**：会话内官方 Quote 决定自己的插入格式，本包的复制动作只接收文本，不携带行号或文件位置。以下规则适用于聊天外任意选区。内容自己声明的出处优先——选区外层元素带 `data-quote-source`（文件预览写文件名、灵感空间写文章名）就用它；同一元素再带 `data-quote-ref`（绝对路径、链接）时，发给模型的署名行附上这个位置（`—— 引用自「README.md」（/abs/path/README.md）`），chip 上仍只显示短名字，点 chip 的预览卡底部列出位置。没有声明出处的选区（对话本身）回退为当前会话显示标题：chip、预览标题和模型署名都使用它；会话标题也不存在时才显示正文摘录，模型收到不带出处的引用块（`—— 引用`），发出后的卡片只显示正文。

**降级矩阵**：无当前会话 → 「引用到当前会话」隐藏，复制保留；没有官方 SideChat 或宿主较旧时，只是没有官方侧聊动作，本包其他能力不变。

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
- **顺序**：内置两行（引用到当前会话 / 复制）恒在前，贡献行按注册顺序追加在后。
- **降级**：quote 缺席 → 探测落空、动作永不出现（静默，不要 inject 本服务）；你的插件缺席 → 它的行不出现。两侧都不炸。
- **时序**：注册发生在 boot 期；apply 时探测不到就说明 quote 未装或晚于你的插件加载——按降级处理即可。
- **健壮性**：贡献的 `label` / `available` / `run` 抛错只进日志——label 降级为 id、available 降级为隐藏、run 静默，绝不拖垮菜单。
- 契约全文见 `src/client/registry.ts`。

## Compatibility

- npm 发布线（`@deepseek-ai/dsh@0.1.5-rc.1`）：✅ 社区引用能力完整——`shell.overlay` 座位（ui-layout 帧）与会话输入机（`conversation.input.for`）在该线均在，`minHost` 钉在 0.1.5-rc.1；官方 SideChat 的有无不影响这些能力。
- 当前适配线：✅（verifiedHost: 0.3.0-alpha.1）——官方 Quote、SideChat 与社区复制的组合在本线验证。
- **座位探测降级**：可见表面走 `ctx.slots.inject` 注册——宿主不声明 overlay 座位时浮层整体静默缺席，不影响启动；headless profile 没有浏览器消费者，本插件在那里不贡献任何东西。Host 入口只是让安装与客户端发现可见的空 UI 插件，不再挂载 Remote。
- **Chat 使用官方引用入口**：官方 `conversation.chat.text-interaction` 负责会话内选区与引用插入；本插件在 `conversation.chat.selection-actions` 只追加复制。官方动作载荷只提供文本，不提供文件或行号，因此会话内扩展不从 DOM 推断来源位置。只有该动作位存在时，任意选区菜单才排除官方 `data-text-interaction-source` 区域；旧宿主继续使用原菜单。聊天外来源仍由内容显式声明。
- **选区读取是 last-resort DOM anchor**：读取 `window.getSelection()` 的文本、矩形及标准公式 annotation；读取本身抛错时按「安静消失」兜底，绝不拖垮启动。
- **侧边对话由官方独立提供**：未发布过的社区 `@khorsheed/dsh-sidechat` 已退役，Quote 的旧 `quote.addRef` / `openWith` 适配层也已删除，不维护新旧两套会话实现。官方实验 SideChat 需另行安装，本包不挂载、不依赖它；缺席时仅没有官方侧聊动作。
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

**路由：官方侧边对话**：本包没有侧聊路由。官方 SideChat 在自己的 `conversation.chat.selection-actions` 条目中调用 `sidechat.fork`，等待子会话出现在客户端列表，经官方输入机 `insertQuote` 写入初始引用，再用 `sidebarRight.openResourceIn` 打开侧栏。组合测试把官方 Quote、官方 SideChat 和本包复制同时挂载，验证两种加载顺序及卸载只撤走本包条目。

**动作注册表**：`ctx.quoteActions`（`src/client/registry.ts`）在 client apply 最顶部 provide；注册即追加、dispose 即移除，菜单经 `useSyncExternalStore` 订阅，热增删同帧反映。`list()` 的引用在两次变更间保持稳定，直接充当 getSnapshot。

**主会话判定（跨宿主形状）**：宿主 0.1.6-alpha.2 起 `SessionListState.current` 退役，主视图会话改由每个 summary 的 `retainedBy.mainView` 计数表达；菜单先探计数、再回退旧字段，npm 线与源码线共用同一份代码。

**身份同名**：cordis 行 id `quote` 与 `clientBundle('@khorsheed/dsh-quote')` 同名。

**导出**：`/client` 导出插件本体（`apply`/`inject`）、`SelectionQuoteMenu`、`QuoteActionRegistryRuntime` 与注册表/选区 seam 的类型；Host 入口是纯 UI 插件的空 `apply`，`/types` 子路径提供引用文本与 chip 辅助类型，不再导出 Remote。
