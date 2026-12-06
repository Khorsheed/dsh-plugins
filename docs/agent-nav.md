# 模型动作 → 侧栏去向：统一契约

本文回答一个问题：**模型新建或写入了用户看得见的东西之后，用户怎么到那个位置去**。学习、游戏、剪辑、写作、协作间等所有带侧栏的模式插件都按此执行，不要各自发明「自动打开」的判据或私有的跳转通道。

来源：提案 agent-sidebar-navigation（2026-10-30，用户逐条拍板）。共享实现：`packages/client-ui-agent-nav`（源码面库，各插件打包时内联）。

## 三件事，各只有一种做法

| 层 | 唯一做法 | 不要再做 |
|---|---|---|
| 地址 | 每个面板的每个用户可见位置有一个类型化地址（面板的 `navigation.params` 类型，`SidebarRightTabParamsMap` 里声明）；外部只经由它进入 | 模块级全局（`parkedNav`、`requestPanelProject`）、全页单槽（`RevealedProject`）、从外面直写面板内部 store |
| 信号 | 写入类工具在回答末尾加**一行**去向：`⟦dsh-nav⟧{"id","kind","params","label"}` | 浏览器轮询「最近活动」决定跳转；用正则解析中文回答找位置 |
| 呈现 | 跟随器 `startNavFollower` + 唯一规则 `decideFollow`；会话里只有一种**固定**卡片壳（工具行下 + 回合尾），门开到去向；插件只交数据（标签、可选的状态与门上的字），不画任何卡片界面 | 工具行自己 `sawRunning` 自动打开；每个包一份 `shouldFollow`；插件自己的卡片界面 / 卡片正文组件 / 回合尾折叠 / 从回答文字解析位置 |
| 刷新 | 跟随器对每个实时去向发写入通知（`subscribeWrites(kind)`；面板自己的确认等操作用 `notifyWritten`），面板收到就重读；外加只在页面可见时的 30 秒兜底 | 为了发现模型写入而每几秒轮询 |

### 去向行

```
已登记第 3 章《雨夜》（画布 canvas_x）plan：…
⟦dsh-nav⟧{"id":"canvas:canvas_x:chapter:3:plan:1730…","kind":"canvas","params":{"canvasId":"canvas_x","face":"manuscripts","item":"3","focus":"plan"},"label":"第 3 章《雨夜》"}
```

画布里的体裁独立页使用 `page` 和可选 `param`，而不是 `face`。这类页面由画布绘制原生面包屑与返回按钮，插件不另画返回控件：

```
⟦dsh-nav⟧{"id":"canvas:canvas_x:delete:del_1","kind":"canvas","params":{"canvasId":"canvas_x","page":"novel:chapter-recycle","heading":"章节回收站"},"label":"章节回收站"}
```

- `kind`：拥有这个位置的右栏 tab kind；`params`：该 kind 的地址；`id`：每次落地唯一（跟随器按 id 只处理一次，日志按 id 关联）；`label`：卡片上给人看的字。
- 自动打开分两种资格：明确打开 / 交付物带顶层 `follow: "always"`；需要用户处理的结果带 `card.awaiting: true`。两者都没有的去向是**普通进度**，只留卡片和写入通知。`always` 也不绕过下面的实时、窄屏、忙碌、每回合一次等保护。
- 为什么是一行文字：工具结果只有内容块，没有不进模型的旁路字段；自造会话事件类型在登记它的包卸载后会让整份历史打不开。一行文字在哪里都无害。
- 宿主侧（工具）不能在运行时 import 源码面库（宿主面不打包），所以各包用一个小的内联 `nav-line.ts` 写这一行，**测试里用 `readDestinations` 钉住格式**（见 `packages/canvas/tests/nav-line.spec.ts`）。
- 落点 = 刚做的那件事：建了第 3 章就是第 3 章，不是章节列表、不是项目页。
- 回答文字不要写「已在右栏打开」——工具执行时并不知道浏览器会不会跟。写「在画布『章节』页签的第 3 章（会话里有卡片直达）」。
- 房间里有桌面行（`room/desk-*`）把东西带进房间时，回答不带去向行（一个来源移动侧栏，不能两个）。

### 跟随规则（U2/U4/U7）

工具回答的去向行之外，跟随器也读各包自己的会话事件（`startNavFollower` 的 `events` 选项，如协作间的 `room/desk-*`）：同样只看实时追加的事件，同一条规则，带上这次是协调者还是成员做的。


`decideFollow` 依次检查，第一条不满足的给出原因：

| 顺序 | 条件 | 不满足时 |
|---|---|---|
| 1 | 这个 id 没处理过 | skip `seen` |
| 2 | 实时：调用的 `tool/call` 和结果都是事件窗口的 `append` | skip `replay`（翻历史、刷新、重连都不跳） |
| 3 | 明确交付（`follow: "always"`）或等待用户处理（`card.awaiting: true`） | badge `informational`（普通进度只留卡片） |
| 4 | 结果属于屏幕上的会话 | badge `offscreen` |
| 5 | 房间里不是成员的写入 | badge `member` |
| 6 | 窗口宽 ≥ 820px | badge `narrow` |
| 7 | 20 秒内没在面板里操作（`interactionHandlers`），或没有 `holdInteraction()` 声明的任务期保护 | badge `busy` |
| 8 | 本回合还没跳过 | badge `turn-once` |
| — | 全满足 | follow `watched` |

「实时」的判据来自宿主：会话事件窗口（`sessions.binding(id).eventSource`）把实时事件发布为 `append`，打开会话 / 重连 / 向前翻页发布为 `replace` / `prepend`。跟随器只看 `append`，所以不依赖工具行是否渲染（回合结束后宿主会把工具行折进「已调用工具」）。

badge 由各包决定样子（画布：标签条小点）。卡片永远在，点了就去。

持续任务不能只靠 20 秒空闲窗口：试玩、未交卷试卷、写作草稿、剪辑播放 / 提议核对、资产盘点等用 `holdInteraction()` 声明任务期保护，任务结束或卸载时调用返回的停止函数；主动把工作交给模型前先停止。任何插件都不得自动收起或关闭会话列表等全局导航区域，布局由用户控制。

### 卡片壳（固定）

壳是固定的，插件只交数据：调用就显示，不调用就没有；流程删了，调用跟着删，界面不会残留。丰富的内容（计划全文、改动对比、提议明细、图片）只在门打开的侧栏里。

- **一张卡**：模式名 · 标签 · 状态（可选）· 门。状态只在这次写入**在当前页面实时到达**时显示；刷新或翻历史后只剩标签和「查看 →」（要看真实状态就点进面板）。
- **插件交数据的两个时机**：
  1. 写入时：去向行带 `card: { status, awaiting, door }`（如小说计划 `{ status: '等你确认', awaiting: true, door: '查看并确认计划 →' }`）。
  2. 你在面板里改变了那个状态时：插件调用 `updateCards(kind, 位置的部分参数, { status, awaiting, door })`（如章节页「确认计划」→「已确认」）。同一位置后来又有一次带卡片数据的实时写入（模型用工具确认了计划），也会更新这个位置先前的卡片。
- **登记**：`registerDestinationCards(effect, slots, conversation, { owner, tools, locale, face, turnTail? })` 给每个写入工具挂一行卡片，并在回合尾挂一份汇总（一回合只写了一处就是一张卡，多处就是一张多行卡，每处一行一个门）。`face` 只有 `copy()`（模式名、进行中、失败、门、汇总标题的字）和 `go()`。
- **模式自己的回合汇总**：`registerTurnSummary(…, { owner, kind, face, load })`，插件只提供 `load({ sessionId, turn })` 返回 `{ title, rows: [{ label, destination? }] }`，壳画成多行卡（游戏的「本轮改动」）；这时工具卡登记用 `turnTail: false`，免得同一处改动出现两次。
- **协作间的消息条**也用同一个壳（`DestinationCard`），插件只给文字和地址。
- **机械检查**（`pnpm check:plugins`）：一个包只能给自己定义了的工具挂卡片；写去向行（`src/nav-line.ts`）的包必须挂卡片。

### 刷新

- 跟随器读到实时去向（无论跟不跟随）都会对该 kind 发写入通知；cardsOnly 的跟随器（reader）也照发。
- 面板用 `subscribeWrites(kind, 重读)` 代替「为发现模型写入的轮询」；面板里自己的操作若会改变会话卡片显示的状态（确认计划、采用大纲），调用 `notifyWritten`。
- 兜底：只在页面可见时 30 秒一次，接住屏幕上那个会话看不到的写入（另一个标签页 / 设备、宿主重启、成员在自己会话里的写入）。
- 后台任务进度（导入、转写、导出、抓取）不经过会话，照常轮询，但只在任务进行中才轮询。

### 日志与定位

每次判断一行：

```
[nav] dest=<id> kind=<kind> decision=follow|badge|skip reason=<原因> session=<会话>
```

「没跳到」时按顺序查：回答末尾有没有去向行 → 控制台有没有这条 `[nav]` → decision/reason 是什么 → 面板有没有按 params 落位。

## 接入一个模式插件

1. 面板：在 `SidebarRightTabParamsMap` 声明 kind 的地址类型；面板体读 `tab.navigation.params` + `revision`，每个 revision 应用一次。提供一个 `go(params)`（打开 tab + 落位），所有外部入口（卡片、桌面行、跟随器）都走它。
2. 工具：写入类工具回答末尾加去向行（内联 `nav-line.ts` + 钉格式的测试）；明确打开 / 交付物声明 `follow: 'always'`，待用户处理的结果声明 `card.awaiting`，普通进度不加自动打开资格。
3. 客户端：`startNavFollower(followerHostOf(ctx.get), { kinds, open: go, badge })`；面板根节点 `{...interactionHandlers}`；持续任务用 `holdInteraction()`，不要在面板挂载时自动收起其他布局区域。
4. 卡片：`registerDestinationCards`；要提示用户处理时在去向行带 `card` 数据，面板里结束这个状态的操作调用 `updateCards`。不写任何卡片界面、回合尾折叠或从回答文字找位置。
5. 刷新：`subscribeWrites(kind)` + 30 秒可见兜底；不为发现模型写入而轮询。
6. `package.json` devDependencies 加 `"@khorsheed/dsh-client-ui-agent-nav": "workspace:*"`，`scripts/check-plugin-independence.ts` 的 `ALLOWED_EDGES` 加这条边。

## 进度

| 包 | 状态 |
|---|---|
| 固定卡片壳（11-02） | 插件不再画卡片：小说的四种卡片正文、游戏回合卡界面、各包协作间消息条的样式都删了；卡片状态只来自插件交的数据（去向行的 `card` + `updateCards`），只在实时到达的卡片上显示；`check:plugins` 校验卡片登记与工具对得上 |
| 统一收尾（11-01） | 各包只剩统一机制：画布三个写入工具、小说（计划 / 正文 / 大纲 / 对账正文）、图书馆七个工具、游戏（工具行；回合卡作为壳里的正文，`turnTail: false`）、剪辑四个工具、阅读器两个工具都用同一个卡片壳；删掉了各包自己的卡片 / 回合尾折叠 / 回答文字解析、图书馆站点页的「等着跳」与宿主侧旧揭示代码、小说已退役的章节页和规划页；为发现模型写入的轮询（画布 4 秒、小说计划卡 10 秒、阅读器笔记 5 秒、游戏 6 / 8 秒、剪辑 3 / 8 / 15 秒、图书馆提示）都换成写入通知 + 30 秒兜底；游戏成员在协作间的发布 / 提议发 `room/desk-wrote`。剩下的轮询只跟后台任务进度 |
| canvas、canvas-novel | 已接入（P1）。章节一律落在「章节」页签里的第 N 章；明确打开、正文 / 成稿用 `follow: 'always'`，计划 / 大纲等待确认用 `awaiting`，评论 / 对账只给卡片；写作草稿持续 `holdInteraction()`；不再自动收起左侧会话列表 |
| library | 已接入（P2）。项目、书、路线（落到要「采用」的那本书）、讲义、测验、拍页各落确切位置；项目 / 书 / 讲义用 `follow: 'always'`，路线 / 测验 / 订正用 `awaiting`，拍页和记忆卡只给卡片；记卡片不跳（右栏「已记下」提示是入口）；5 秒揭示轮询和 `RevealedProject` 已删；站点页的等待已删：点「开始 / 出题」把事情交给模型时调 `releaseInteraction()`，讲义 / 测验写好由跟随器直接打开；未交卷的试卷用 `holdInteraction()`，新题只留卡片，交卷 / 离开后停止；记卡片的去向是只给卡片的 `library-record`，它的写入通知触发「已记下」提示 |
| game | 已接入（P2）。`game_publish` 去掉 `show`，去向按版本改动推出（单个元素 / 元素列表 / 试玩；候选一律试玩）；`game_open` 和首个可玩版本用 `follow: 'always'`，候选版本用 `awaiting`，后续例行发布只给回合卡；试玩、参数调整、元素 / 策划详情用 `holdInteraction()`（全页生效，也会挡住其他面板的自动跳）；不设小点（回合卡已列出改动）；旧的 820px 例外取消，统一按窄屏规则 |
| video-studio | 已接入（P2）。工程 / 素材 / 文稿里的提议组（滚动并闪烁）/ 导出 可寻址；工程打开用 `follow: 'always'`，提议组用 `awaiting`，素材导入和导出排队只给卡片；播放和提议核对的任务期保护用 `holdInteraction()`；去掉 `requestPanelProject`。没有标签小点；会话里四个工具都有卡片 |
| asset-manager | 已接入。盘点草稿用 `awaiting`，重复快照和配置保存只给卡片；盘点和账户编辑用 `holdInteraction()`；会话里 `asset_import` / `asset_profile` 都有卡片 |
| room 桌面行 | 已接入（P3，11-01）。跟随由跟随器的 `events` 读各包自己的 `room/desk-*` 实时事件（`deskDestinationsOf`），同一条 `decideFollow` 带角色判定：协调者的打开跟随，成员的只亮点（画布：标签条小点）；画布协调者的「写了…」不动（写在房间已经显示的画布上）。四份 `shouldFollow` / 20 秒窗口已删，消息条只放门。画布「写了…」的门按 `deskWritePlace` 落位：写了章节到那一章正文，只动一张卡 / 一篇成稿到那一项，动了多张卡到「设定」并按下临时筛选「本轮改动」（`CanvasNavParams.cards`）；小说桌面条目带章号（旧事件从标题读） |
| reader | 已接入（P3），只给卡片：`reader_note`（结论 / 讨论）落到文章的「笔记」页签，`reader_translate` 落到文章正文；`'reader'` 地址 `{ entryId, tab? }`，面板每个 revision 应用一次；会话里两个工具都有卡片；跟随器以 cardsOnly 运行（从不自动跳，只发写入通知） |
