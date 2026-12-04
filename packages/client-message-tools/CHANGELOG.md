# 变更记录

## 0.3.6（2026-11-14）

- 用户气泡改用官方文本渲染管线，保留换行和长消息布局；编辑重发默认恢复原消息使用的模型。
- 完成宿主 rc.2 / rc.3 兼容验证，导入会话的撤回与恢复保留既有降级语义。

## 未发布

- 修复首条、单步和失败消息编辑时不显示模型选择器：按真实宿主事件顺序还原该消息自己的模型，不再误取后续 step。
- **编辑重发默认沿用原消息模型**：原生会话按目标消息实际发出的请求恢复 provider/model/推理强度，不再默认落到当前 DeepSeek；打开或取消编辑不改变模型，保存时才切换并重发。外部 CLI 协调者房间不再显示不生效的原生模型选择器，重发继续使用成员当前的模型配置。

## 0.3.5（2026-10-26）

- **长消息自动折叠**：你发出的消息超过 600 字或 12 行时，在所有会话里折叠成约十行、底部渐隐，点开看全文；会话里最新的一条保持展开，直到你发下一条。你自己点过的展开/收起按消息记在浏览器里。
- **折叠按钮放进气泡里**：展开/收起不再单独占一行，改成气泡右下角的小圆形箭头（折叠时压在渐隐上，展开后收进底部留白并翻转方向），深浅主题下都清楚。
- **会话引用显示成标签**：用 @ 菜单引用的其它会话，在你的消息气泡里显示为「@标题」标签，不再露出 `@[标题](dsh-session:…)` 原文；句子中间的标签留在句子里。
- **README 重写**：改为大白话说明；仓内目录随 npm 包名改为 `packages/client-message-tools`（包名不变，安装与设置无感）。

## 0.3.4（2026-10-22）

适配宿主 0.2.1 线：verifiedHost 前移至 0.2.1-rc.1，`@deepseek-ai/dsh-*` peer 区间加宽覆盖 0.2.1 并声明 `engines.dsh`（`>=0.1.5-rc.1 <0.3.0-0`）；退役 load 期 invariant 伴生探针（本包为空仪式，无行为变化）。

- **shadow 渲染跟随宿主字号轴**（修复 [Khorsheed/dsh-plugins#1](https://github.com/Khorsheed/dsh-plugins/issues/1)，841ab4c0）：shadow 用户气泡与撤回分隔线此前硬编码字号行高（气泡 16px/24px，是官方气泡迁 token 前的旧克隆）——非默认 `ui-theme.fontSize` 下 shadow 气泡比官方面大约 23%，默认字号下也是 16px 对官方 14px。现在气泡、分隔线标题、回放条目的字号行高全部镜像官方（ui-chat MessageItem）并跟随 body 发布的字号轴，标记与前导几何随轴缩放；模型 chip 属 composer chrome 保持固定
- **用户消息图片改经 0.2.1 官方图片工厂渲染**：0.2.1-alpha.3 移除 `renderMessageImages`、官方图廊迁到 ui-attachment 的 `conversation.images.content` 工厂；shadow 的两个视图在自身渲染里就地调用该工厂（与官方槽位条目同一渲染路径，像素一致），旧宿主优先走 legacy prop——0.1.5 至 0.2.1-alpha.2 行为不变，组合里没有 ui-attachment 时按官方同款语义省略不渲染、工厂后到即自愈。minHost 不变。见 [Agent Note](../../.agents/notes/implemented/architecture/2026-10-18-host-021-message-tools-images-factory.md)
- **修复编辑/撤回后「已调用工具」折叠头残留**：宿主 ≥0.1.7-alpha.1 把一轮的过程行包进按组键盖章的容器，此前的隐藏规则只按节点键逐行生效——成员行藏了，折叠头容器还亮着，被撤回的内容看似「只剩工具行」。现在组成员关系读官方类型化分组契约（而非 DOM），全部成员隐藏的组容器一并隐藏，部分隐藏的组保留其头。见 [Agent Note](../../.agents/notes/implemented/bug-fix/2026-10-14-message-tools-group-row-hiding.md)

## 0.3.3（2026-09-30）

无功能变更。加宽 `@deepseek-ai/dsh-*` peer 区间以覆盖宿主 0.2.0（0.2.0 的兼容闸会禁用 peer 区间不覆盖宿主版本的已装插件）。

## 0.3.2（2026-09-27）

适配宿主 0.1.7-rc.2 线（verifiedHost 前移至 0.1.7-rc.2）。

- **适配 rc.2 的 `ModelDirectoryState.pending`**：rc.2 起模型目录自己持有在途选择，`pending: ModelSelection | null` 成为必填字段；本包从不渲染的空目录 stub 去掉 `: ModelDirectoryState` 标注、补上 `pending: null`，改按结构受检——同一份字面量在 rc.1（无此字段，新鲜字面量会撞 excess-property 检查）与 rc.2（必填）上都编译通过。双线行为不变

## 0.3.1（2026-09-26）

适配宿主 rc.1 线并实证 0.1.5/0.1.7 双线可用（0.1.5-rc.1 全量 boot 实证，2026-09-25）。

- 会话内消息的 source 改盖 V4 生产者归属 kind（退役的 `plugin` 外壳在 rc.1 持久层写入即抛）；`conversation.chat.node` 的 rc.1 契约复验通过
- 恢复投影（restore）移到 fold 语义门后发布
- 「打开来源」等跳转改走官方浏览器开链；`select` 的 RemoteResult/mainView 推导修正
- 图标自持化：rc.1 图标图样由 `sync-icon-artwork` 生成器摊平进包内 `src/client/icons.tsx`（双线渲染同一份图样）；包自持的补充图标迁名 `icons-local.tsx`
- 插件清单展示元数据（`locale/*.json`）：rc.1 宿主插件页的卡面标题/描述中文化
- 撤回分隔线的展开回放不再丢图：被撤回用户消息的图片现在经官方附件画廊槽位（`renderMessageImages`）随原文一起重放；组合里没有附件 UI 时退化为纯文本回放，不报错
- 纯图片消息从前显示「已撤回 0 条消息」并落到「撤回的内容不在当前已加载的历史中」的空态（内容其实加载着），现在计为 1 条并正常回放；`WithdrawnEntry` 新增 `images`
- 两份 README 补齐记录：回放包含图片、纯图片消息计入 N；同时写明编辑与撤回回填仍只带文本（宿主没有公开的"文本 + 图片一起设置草稿"API，图片只能作为一次新上传重新登记）

## 0.3.0（2026-09-11）

适配宿主 0.1.5 线。

- **BREAKING**：minHost 前移至 `0.1.5-rc.1`；宿主 `0.1.2-rc.1` ~ `0.1.4.x` 的用户请停留在 0.2.x 线（末版 `0.2.0`）
- 撤回/恢复投影适配 0.1.5 的会话格式：`assistant/attempt`（每次模型尝试一条聚合 settlement）取代已退役的 `assistant/chunk`；surfaceOp replace 字段 `start`/`end` 更名 `startSeq`/`endSeq`，撤回与就地编辑写出的替换 op 同步改用新名
- 开发基线随仓内 pin 对齐官方 `0.1.5-rc.1` / cordis `4.0.2`；peer 范围保持宽松

## 0.2.0（2026-09-10）

适配宿主 0.1.2 线。

- **BREAKING**：minHost 前移至 `0.1.2-rc.1`；宿主 `0.1.0-rc.6` ~ `0.1.1-rc.2` 的用户请停留在 0.1.x 线（末版 `0.1.0`）
- 会话事件读取走 `Session.snapshotEvents()` / `eventAt`（`session.events` 已随宿主移除），事件序号全面品牌化为 `SessionSeq`
- 导入面迁移：client bundle 不再引用宿主已删除的 `dsh-client-runtime`

## 0.1.0（2026-08-22）

首个公开发布；此前在内部迭代至 0.4.x。

- 每条用户消息带复制/编辑/撤回操作行，已吸入轮次的 steering 消息同样支持
- 就地编辑：内联编辑框带模型 chip，保存后从该处重新生成，已编辑的气泡可再次编辑
- 真撤回不是打标记：消息及其后内容彻底离开模型上下文，折叠为可展开的「已撤回 N 条消息」分隔线
- 草稿回填：撤回成功后把原文回填到 composer 草稿，绝不自动发送
- 一键恢复到对话末尾：用户消息逐字重放，助手文本归入「已恢复」组；工具调用永不重放
