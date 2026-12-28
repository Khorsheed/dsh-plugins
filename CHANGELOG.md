# 变更记录

monorepo 级别的发布摘要；各包的完整变更见 `packages/<包>/CHANGELOG.md`。

## 2026-12-28 发布波：宿主 0.4.0-rc.1 兼容与多 Agent 体验更新

- **范围**：33 个已有包按 PATCH 前移。11 个未首发包继续单独审核，Mobile 待真机复验后单独发布。
- **宿主兼容**：完成 0.4.0-rc.1 的依赖、接口、组合与打包验证；移除已下架的 Workflow/Ralph 组合行，继续保留各包的最低宿主版本和独立验收边界。
- **协作与设置**：local-agent 家族六包同版 0.2.4，完善模型推理强度、委派恢复与成员能力；委派、压缩提醒和开发机连接的设置归入所属包或组件，不再重复单列。
- **体验更新**：能力目录接入官方连接器发现，上下文透镜补充会话上下文与成员执行视图，Worktrees 支持项目发现和后台会话；补充个人工作台的 Web 与手机端文档截图。
- **版本清单**：ankh-guard 0.4.6、basic 0.1.3、bundle-local-agent 0.3.4、capability-catalog 0.2.2、capture 0.1.5、client-message-tools 0.3.7、client-session-title-edit 0.2.9、context-guard 0.2.9、context-lens 0.1.3、dev-suite 0.1.3、file-preview 0.4.6、game 0.1.3、gamedev-suite 0.1.4、inline-html-render 0.1.19、learning-suite 0.1.3、library 0.1.3、local-agent 家族六包 0.2.4、local-files 0.1.6、quote 0.1.7、reader 0.3.4、room 0.2.7、taskpilot 0.3.8、transcribe 0.1.2、typesafe 0.1.7、video-studio 0.1.2、video-suite 0.1.3、whalesong 0.2.8、worktrees 0.3.5。

## 2026-11-14 发布波：宿主 0.2.2-rc.2 / rc.3 双线兼容与协作体验修复

- **兼容与安装**：35 个已发布包按 PATCH 前移，完成 rc.2 / rc.3 的构建、组合与安装验证。canvas、canvas-novel、datasets、eval、eval-suite、lab、sidechat、writing-suite 八个未首发包继续 deferred，不混入本波。
- **协作与恢复**：room 0.2.6 明确重启中断的关闭与续跑，续跑节点可被 Context Lens 正确定位，「立即载入」的 Remote 参数和错误反馈补齐；local-agent 家族六包同版 0.2.3，完善执行记录、成员子智能体镜像、后台任务和用量归属，并修复 Linux 下成员续跑的会话写锁竞争；context-lens 0.1.2 增加官方全日志统计与续跑定位；library 0.1.2 的同毫秒事件按写入顺序展示。
- **官方能力接入**：mobile 0.2.2 接入可复用目录选择流程并保留 rc.2 降级；capability-catalog 0.2.1 接入 MCP 管理器；file-preview 0.4.5 持久化 bash 文件写入；worktrees 0.3.4 支持官方工作池与 Forge 评审；taskpilot 0.3.7 在当前右栏打开子 agent；inline-html-render 0.1.18 修正 CSP 并增加加载重试；transcribe 0.1.1 注册官方语音 provider。
- **版本清单**：ankh-guard 0.4.5、basic 0.1.2、bundle-local-agent 0.3.3、capability-catalog 0.2.1、capture 0.1.4、client-message-tools 0.3.6、client-session-title-edit 0.2.8、context-guard 0.2.8、context-lens 0.1.2、dev-suite 0.1.2、file-preview 0.4.5、game 0.1.2、gamedev-suite 0.1.3、inline-html-render 0.1.18、learning-suite 0.1.2、library 0.1.2、local-agent 家族六包 0.2.3、local-files 0.1.5、message-timeline 0.2.9、mobile 0.2.2、quote 0.1.6、reader 0.3.3、room 0.2.6、taskpilot 0.3.7、transcribe 0.1.1、typesafe 0.1.6、video-studio 0.1.1、video-suite 0.1.2、whalesong 0.2.7、worktrees 0.3.4。
- **文档**：各包 CHANGELOG 同步上述变化；README 移除过时截图和重复的 Agent 安装指南，兼容性按真实验收分别标注，不统一虚标 rc.3。

## Unreleased —— 2026-10-24 发布波：七个套件首发 + 套件成员首发 + 家族版本前移

- **套件首发(七个)**:`dsh-basic` 0.1.0(基础体验,12 成员)、`dsh-dev-suite` / `dsh-writing-suite` / `dsh-learning-suite` / `dsh-video-suite` / `dsh-gamedev-suite` 0.1.0、`dsh-eval-suite` 0.1.0——模式包首发前改名为 `-suite`;gamedev / video 带上 local-agent 家族与协作间;ankh-guard、context-lens 从 basic 移到 dev
- **成员首发**:canvas 0.6.0、canvas-novel 0.1.0、context-lens 0.1.0、transcribe 0.1.0、library 0.1.0、video-studio 0.1.0、game 0.1.0、datasets / eval / lab 0.2.0-rc.1、mission 0.3.0-rc.1
- **家族与成员前移**:local-agent 家族七包同版 0.2.0-rc.4;bundle-local-agent 0.4.0(并入协作间,卡名「多Agent协作」);room 0.2.3、context-guard 0.2.6、message-timeline 0.2.6、quote 0.1.4、typesafe 0.1.4、capture 0.1.3、reader 0.3.1
- **退役**:`@khorsheed/dsh-presets`(preset 行归各模式套件)、`@khorsheed/dsh-bundle-conversation-toolbox`(成员全在 basic 里),npm 上 deprecate
- 本波全部包:`dsh-basic` 0.1.0, `dsh-eval-suite` 0.1.0, `dsh-bundle-local-agent` 0.4.0, `dsh-canvas` 0.6.0, `dsh-canvas-novel` 0.1.0, `dsh-capture` 0.1.3, `dsh-context-guard` 0.2.6, `dsh-context-lens` 0.1.0, `dsh-datasets` 0.2.0-rc.1, `dsh-dev-suite` 0.1.0, `dsh-reader` 0.3.1, `dsh-eval` 0.2.0-rc.1, `dsh-game` 0.1.0, `dsh-gamedev-suite` 0.1.0, `dsh-lab` 0.2.0-rc.1, `dsh-learning-suite` 0.1.0, `dsh-library` 0.1.0, `dsh-local-agent` 0.2.0-rc.4, `dsh-local-agent-claude-code` 0.2.0-rc.4, `dsh-local-agent-codex` 0.2.0-rc.4, `dsh-local-agent-dsh-headless` 0.2.0-rc.4, `dsh-local-agent-dsh` 0.2.0-rc.4, `dsh-local-agent-kimi` 0.2.0-rc.4, `dsh-message-timeline` 0.2.6, `dsh-mission` 0.3.0-rc.1, `dsh-quote` 0.1.4, `dsh-room` 0.2.3, `dsh-transcribe` 0.1.0, `dsh-typesafe` 0.1.4, `dsh-video-suite` 0.1.0, `dsh-video-studio` 0.1.0, `dsh-writing-suite` 0.1.0

## 2026-10-22 发布波：24 包版本前移(dsh-basic / dsh-dev / context-lens 当时未能首发,转入 2026-10-24 波)

- **首发三包**：`@khorsheed/dsh-basic` 0.1.0（基础体验整合包，14 成员）、`@khorsheed/dsh-dev` 0.1.0（开发模式包）、`@khorsheed/dsh-context-lens` 0.1.0（上下文透镜：请求/耗时双视角，自 request-inspector 更名）
- **local-agent 家族七包**：core / dsh-headless / claude-code / codex / kimi / dsh 同版 0.2.0-rc.3（dsh-headless 的 rc.2 版本号被 npm 发布流水线占用、409 拒绝复用，家族同版线整体上移 rc.3），bundle-local-agent 0.3.0（成员侧认证破坏性变更，按 0.x 语义 minor 进位）——认证统一为端点凭据（OAuth/网页登录全删）、可用模型名单统一且目录改端点取词、设置面整合为「本机 Agent 委派」家族卡、宿主 0.2.1 的 startActivation 迁移
- **dsh-basic 成员**：ankh-guard 0.4.3（启动环境 scrub 扩到 NODE_PATH/NODE_OPTIONS 等）、capability-catalog 0.1.99（preset 生效范围编辑、read_skill_file）、client-message-tools 0.3.4（影子渲染跟随宿主字号轴，修复社区 issue #1）、session-title-edit 0.2.6、context-guard 0.2.5（设置卡回归插件页）、file-preview 0.4.2（图片路由修复 + 免 Agent 读取面）、inline-html-render 0.1.16、local-files 0.1.3（文件树搜索）、message-timeline 0.2.5（turn 大纲一等行）、mobile 0.1.4（全宽移动面板整编）、quote 0.1.3（结构化引用 chip）、taskpilot 0.3.5、whalesong 0.2.5
- **dsh-dev 成员**：room 0.2.2（输入条草稿接入官方 input machine）、typesafe 0.1.3（typesafe-tool 折进 `./tool`）、worktrees 0.3.2（9 个 agent-free 查询动词；核心 cordis 键改名 `worktreesCore`，程序消费方注意）
- **全波共性**：适配宿主 0.2.1 线（peer 区间追加 `^0.2.1-rc.1`、invariant 伴随件退役改 `engines.dsh` 声明、verifiedHost 前移）

## Unreleased —— 2026-10-18 host-021 波伴生工具包收尾：typesafe-tool 折进 typesafe

- **工具行折进核心包**：`@khorsheed/dsh-typesafe-tool` 退役（目录删除，登记进 `scripts/retired-packages.ts`；已发布的 0.1.2 npm 名随同一发布波 deprecate），工具行改为核心包的 `./tool` 组合入口（`@khorsheed/dsh-typesafe/tool`）。preset 行 id（`typesafe-tool`）与 `tools:` 配置不变，只改 `name`；工具的 origin owner 与 skill provider 归一到核心包名。不搬能力，只做形态整理（T88 评测家族折叠同形态；room 0.2.0 / worktrees 0.3.0 / local-agent 先例）
- **typesafe 包面变化**：新增 `./tool` export 与 `@deepseek-ai/dsh-tools` peer；`typesafe-decide` skill 与工具行套件随包携带（`skills/`、`tests/tool-row.spec.ts`）；跨包结构缝隙改为同包类型直引。版本不动，随发布波统一治理
- **presets 同步**：dsh-dev preset 的 `typesafe-tool` 行改指 `@khorsheed/dsh-typesafe/tool`（组合状态无损），`dsh.references` 与 README/compat notes 的工具行清单同步
- **检查器**：`check:plugins` 的 `NO_OWN_PATCH` 摘掉 typesafe-tool（`preset-composed-row` 词汇值保留，树内已无该形态包），`COMMUNITY_SERVICE_INJECTORS` 的 `typesafe` 服务改为核心包自注；spec 夹具改用 local-agent-dsh-headless

## Unreleased —— 2026-10-01 评测家族整理（T88）：工具行折进核心包 + 家族整合包 bundle-eval

- **工具行折进核心包**：`@khorsheed/dsh-eval-tool` / `@khorsheed/dsh-datasets-tool` / `@khorsheed/dsh-mission-tool` 三个伴生包退役（目录删除，登记进 `scripts/retired-packages.ts`；npm deprecate 随下一个发布波），工具行改为各核心包的 `./tool` 组合入口（`@khorsheed/dsh-eval/tool` 等）。preset 行 id（`eval-tool` / `datasets-tool` / `mission-tool`）与 `tools:` 配置不变，只改 `name`；工具的 origin owner 改为核心包名。不搬能力，只做形态整理
- **新包 `@khorsheed/dsh-bundle-eval` 0.1.0**：`dsh.bundle.kind: 'family'`，成员 datasets / mission / lab / eval，patch 是成员行的逐字并集；插件页卡片标题「评测」。web-eval profile 改依赖它，不再直接依赖四个成员
- **版本**：评测家族一起前移——datasets / mission / lab / eval 到 0.2.0-rc.1，minHost 与 verifiedHost 统一 0.2.0-rc.2；presets 的 dsh-eval preset 两条工具行改指新入口（随 0.3.0）
- **检查器**：`check:plugins` 去掉三对 core/companion 的 NO_OWN_PATCH / ALLOWED_EDGES，`COMMUNITY_SERVICE_INJECTORS` 改为核心包自注；`check:release-groups` 的 COMPANION_PAIRS 清空；`check:profiles` 认得家族整合包（规则 4 不要求再直接依赖成员，规则 5 让成员的子路径行经整合包解析）

## Unreleased —— 2026-09-30 发布波：宿主 0.2.0 兼容闸适配，28 包暂存 + ankh-guard 打包待发

- **背景**：宿主 0.2.0 带兼容闸——peer 区间不覆盖宿主版本的已装插件会被禁用；全仓 `@deepseek-ai/dsh-*` peer 区间已加宽（`|| ^0.2.0-rc.1`），本波把 29 个已发布包的版本线全部前移（28 包暂存；ankh-guard 因 3080 部署验收在途只打包不暂存，待验收后单独补发）
- **实质变更七包**：presets 0.2.0（dsh-writing preset 写作场景重调——写作者 persona、文风/标点规则随身、goal 行移出、提示段落统一英文书写）、dsh-reader 0.3.0（CORP 拦截图经宿主侧 `fetchImage` 救回）、ankh-guard 0.4.1（guardInvocation 绝对 execPath、awaiting-user 泊驻、`--boot-timeout-ms`）、file-preview 0.4.1（`runNativeCommand` 显式 window 参数适配 0.2.0）、context-guard 0.2.4 / ui-shortcuts 0.2.4 / capability-catalog 0.1.97（设置面直接调用类型化 schemastery `.volatile()`）
- **纯区间重发（15 包 patch，无行为变更）**：bundle-conversation-toolbox 0.1.2、bundle-local-agent 0.1.2、capture 0.1.2、inline-html-render 0.1.15、local-files 0.1.2、message-timeline 0.2.4、client-message-tools 0.3.3、mobile 0.1.3、quote 0.1.2、room 0.2.1、client-session-title-edit 0.2.5、taskpilot 0.3.4、typesafe 0.1.2、typesafe-tool 0.1.2、whalesong 0.2.4
- **local-agent 家族七包同版 0.1.0-rc.8**：按依赖序暂存 core → tool-subagent / dsh-headless → providers（kimi / codex / claude-code / dsh）

## Unreleased —— 2026-09-28 发布波：presets 首上架 + 合并四包 + 三个 fix 包

- **新发**：`@khorsheed/dsh-presets` 0.1.1——三个社区 preset(开发/评测/写作）的声明式 bundle 包（preset as a bundle,宿主 ≥ 0.1.7-rc.1;dsh-dev 的 preset 安装表已指向它)
- **合并包发出**:room 0.2.0(room-tool 折入 `./tool`)、file-preview 0.4.0(ui-file-preview 折入)、worktrees 0.3.0(worktrees-tool 折入 `./tool`)、ankh-guard 0.4.0(preset 可用性审计)——四个退役旧名(dsh-room-tool / dsh-client-ui-file-preview / dsh-worktrees-tool / dsh-client-ui-content-preview)随本波 `npm deprecate`
- **fix 包**:taskpilot 0.3.3(job id 整词匹配 + 轨迹折叠线缆)、session-title-edit 0.2.4(双 DOM 线标题定位)、mobile 0.1.2(public tunnel 恢复 + QR 可达性门禁)——三个在 rc.2 波后合入但未 bump 的修复
- **dev pack 瘦身**(profiles/dev,非 npm 包):移除 13 个 basic 体验成员,只含 8 个开发插件 + ankh-guard 装置;基础体验插件归 dsh-basic 按需安装

## Unreleased —— 2026-09-28 preset 错位事故收尾：四层防错位闸 + room 工具行折回核心包

- **背景**：3080 的 dev preset 因合并边界的版本错位崩坏（preset 行 `@khorsheed/dsh-worktrees/tool` 指向尚未提供该子路径的旧安装；boot 全绿但 preset 坏、会话 resume 报 `never started`）——preset 行挂在注册表 standing scope 上，boot 干净从不等于 preset 可用
- **ankh-guard 0.4.0**：preflight 新增 agent preset 可用性审计——回读干跑 boot 里 preset 注册表的 `broken` 诊断，任何坏 preset 直接 FAIL 掉重启闸（输出列出 preset id 与逐行原因、附修复路径）；无注册表面的宿主降级为无发现，不拦重启
- **`check:profiles` 三条新规则 + 退役登记处**：`scripts/retired-packages.ts` 统一登记退役名（worktrees-tool / ui-file-preview / ui-content-preview）；规则 5b（子路径行要求基础包导出该条目——事故的精确签名）、6（退役名不得再进任何组合）、7（caret 区间必须容纳工作区版本——上线即抓到并修复五处错位：basic/dev 的 file-preview `^0.4.0` 与 ankh-guard `^0.4.0`、dev 的 worktrees `^0.3.0`）；包自身 bundle patch（含 presets 的声明式 preset 行）纳入扫描
- **deploy-3080**：开工前扫描生产 profile 的退役名残留并打印清理配方；各阶段打印 `[deploy-3080 +Ns]` 耗时；头部注明调用方预算纪律（后台默认 600s 超时会把它杀在全新安装中途 → profile 半写，修复 = 原命令重跑）；docs/ops.md 新增「部署卡在中途 / 退役包清理」处置手册
- **room 0.2.0（BREAKING 边界移动）**：`@khorsheed/dsh-room-tool` 折回核心包为 `./tool` 组合条目（canvas `./agent`、worktrees 0.3.0 同模式）；preset 行 id `room-tool` 不变、组合状态无损，引用改为 `@khorsheed/dsh-room/tool`；工具 origin 标签 owner 归核心包；已发布 npm 名 30 → 29，旧名的 `npm deprecate` 留待发布波。presets 包与 dev pack 的 preset 正本同步改指
- **gen-typert 修复（本次部署拦出来的潜伏缺陷）**：scoped `GEN_TYPERT_ONLY` 生成把未选中 sibling 映射到其 lib/types（非注册贡献者），选中包的 face 触及 sibling 的合并声明（room → local-agent 的 SessionEventMap 增强）即报「declaration outside this face」——房间 0.2.0 的首次部署就死在这。现在 scoped 批次沿声明的依赖/peer 边自动扩展（类型可解析性本来就靠这条边声明），scoped 输出与全量生成逐字节一致；无关包依然不选中，邻居 WIP 仍不连坐
- **3080 已前滚**：room 0.2.0 + presets 0.1.1 + ankh-guard 0.4.0 经 reconfigure 路径上线（runner 漂移自动重绑，双份 preflight 含新 preset 审计全过，canary PASS）；生产 profile 的 room-tool 残留（依赖 + overrides 钉）已三清，目录式 dev preset 卸出物同步改指

## Unreleased —— 0.1.7-rc.2 发布波：33 个已发布包带 rc.2 验证标注重发（2026-09-27 版本治理）

- **背景**：宿主基线 0.1.7-rc.1 → 0.1.7-rc.2（版本钉与 CI 已切，全量 build+test 双绿，3080 已跑 rc.2；rc.1→rc.2 逐类清点见 [Agent Note](.agents/notes/implemented/architecture/2026-09-27-host-017-rc2-breaking-changes.md)）。本波把 33 个已发布包带上 rc.2 验证标注发出；canvas / presets / sidechat / datasets / datasets-tool / eval / eval-tool / mission / mission-tool / lab 十包暂缓不动
- **逐包版本**：ankh-guard 0.3.2、bundle-conversation-toolbox 0.1.1、bundle-local-agent 0.1.1、capability-catalog 0.1.96、capture 0.1.1、context-guard 0.2.3、dsh-reader 0.2.1、file-preview 0.3.2、inline-html-render 0.1.14（新改动折叠进未发版本）、local-agent 家族七包 0.1.0-rc.7（同版联动）、local-files 0.1.1、message-timeline 0.2.3、message-tools 0.3.2、mobile 0.1.1、quote 0.1.1、room 0.1.1、room-tool 0.1.1（折叠）、session-title-edit 0.2.3、taskpilot 0.3.2、typesafe 0.1.1、typesafe-tool 0.1.1（折叠）、ui-file-preview 0.3.2、ui-shortcuts 0.2.3（折叠）、whalesong 0.2.3、worktrees 0.2.1、worktrees-tool 0.1.1（折叠）、ui-content-preview 0.1.1
- **compat 标注**：verifiedHost 已在 0.1.7-rc.1 的七包（ankh-guard、两个 bundle、capability-catalog、message-tools、room、worktrees）前移至 0.1.7-rc.2；其余包保持既有 verifiedHost（最近一次逐包宿主 API 审计所在线），README 与 `dsh.compat` 保持一致
- **各包自有改动**：ankh-guard 的 preflight runtime-resolution 修复（tarball profile 误报 FAIL）与 skill 取证防踩坑文案；capability-catalog 默认模式 chip 去高亮；inline-html-render 的 dsh-card 内容签名臂（rc.1 CodeToolbar 吞信息串）；message-tools 适配 rc.2 的 `ModelDirectoryState.pending`；ui-shortcuts 官方 shortcuts 服务双路径（rc.2+ 只贡献 steer-send / compact）；mobile 六处修复；typesafe-tool / worktrees-tool / room-tool 核心服务改声明式 inject（修 rc.1 挂载顺序下工具行静默惰死）；全波 README 截图整理（实拍落地、无图引用删除，长久图床位收进 `profiles/web-basic/docs/screenshots/`）

## Unreleased —— 0.1.7 双线适配波 + 十个已发布包的重发预备（发布流首练）

- **背景**：npm 上十包的产物是 0.1.5 前的形状，rc.1 宿主装上即挂；本波把 rc.1 适配与 0.1.5 回退兼容一次性做完并实证（0.1.5-rc.1 全量 42 包 boot 实证 2026-09-25，含 capture；0.1.7-rc.1 为 3080 生产验证线），十个已发布包 patch+1 重发：ankh-guard 0.3.1、context-guard 0.2.2、file-preview 0.3.1、ui-file-preview 0.3.1、message-timeline 0.2.2、message-tools 0.3.1、session-title-edit 0.2.2、taskpilot 0.3.1、ui-shortcuts 0.2.2、whalesong 0.2.2
- **0.1.5 兼容三层修复**（实证驱动，层层揭开）：① preset-registry 双名探测——rc.1 把官方包改名为 `dsh-agent-preset-registry`，静态导入在只装旧名的 0.1.5 上炸穿 loader 树，改运行期双名探测（ankh-guard / capability-catalog / room）；② typert codec 双形状——0.1.5 loader 校验立即求值 `schema`、rc.1 校验惰性 `create()`，gen-typert 写出接缝给每个 codec 补双形状（全 15 个 typert 包）；③ face 自钉 zod@4——capture 的 puppeteer 链把 zod@3 抬到 profile 根会劫走 face 的裸 `import 'zod'`，pack-dist 现在给带 typert 面的 tarball 保留 zod 依赖
- **图标自持化**：两条宿主线的图标导出名零交集（0.1.5 像素后缀 vs rc.1 字重后缀），外部化引用在 0.1.5 上是 undefined 炸槽位（React #130）；新增 `scripts/sync-icon-artwork.mts` 生成器把用到的 rc.1 图样摊平成 20 个包各自的 `src/client/icons.tsx`（纯 SVG 无宿主身份，双线渲染一致，每包 bundle +0.4~18.5 KB）；上游 `./icons` 发布出口提案见 `docs/upstream-proposals/2026-09-26-ui-primitives-icons-export.md`
- **家族 bundle 行级配置**：成员设置卡从 `plugins.bundle.config`（成员包名）迁到 `plugins.row.config`（`<bundle>#<行 id>`）——成员不再是 profile 直依时插件页只给 bundle 开详情页，卡从 bundle 页的行级「配置」入口打开（local-agent 四 provider + context-guard）
- **插件清单中文化**：37 包补 `locale/*.json` 展示元数据，rc.1 的 `readPluginMeta` 卡面出中文标题/描述

## Unreleased —— capability-catalog：技能环境提示的退役 source 外壳在 rc.1 杀回合（已修）

- **修 turn 级事故**：envHint（`skill` 工具 `tools/post-execute` 上的凭证映射提示）把注入消息盖成 0.1.5 时代的 `{kind: 'plugin', plugin: 'capability-catalog'}`——rc.1 的 v4 持久层在 append 编码时拒绝裸 `'plugin'` kind（退役外壳），拒绝在回合内抛出、被拍平成 `UNKNOWN`，日志停在 `tool/call`（3093 实测：模型加载带已配置凭证声明的技能必炸，普通回合无恙）。这处写入藏在 `as unknown as never` 强转后，逃过了 rc.1 波按构造函数的清查；以字面量 `kind: 'plugin'` 全仓 grep 复核，生产写入只此一处（其余为刻意的测试 fixture 与 message-tools 的旧日志读取侧）
- 修复：改盖生产者自持 kind `{kind: 'capability-catalog', plugin: 'capability-catalog', form: 'env-hint'}`（ankh-guard 先例），自持 kind 在 0.1.5 与 rc.1 双线皆合法，无需探测。新增 `tests/env-hint.spec.ts` 3 例钉住注入 source 形状；包套件 235 绿

## Unreleased —— 预览面板的「刷新当前文件」手势（仓主 2026-09-24 提出）

- `@khorsheed/dsh-client-ui-content-preview` 新增可选 prop `onReload`（contract 同步加 `action.reload` 文案键）：标题行动作区在复制路径之前多一个刷新钮（官方 `IconRefreshOutlineMedium`），仅在调用方注入 `onReload` 时渲染；点击后按钮禁用、图标旋转直至调用方 promise 落定（dsh-reader `.toolSpinning` 先例，含 `prefers-reduced-motion` 回落）。未传 `onReload` 的调用方零变化
- 三个消费面同构接入——`@khorsheed/dsh-local-files` 文件列表详情、`@khorsheed/dsh-worktrees` 详情面板（diff 档重拉 diff、内容/图片档重走 read Remote）、`@khorsheed/dsh-client-ui-file-preview` 产物详情页：重走各自 Remote 读当前文件，重读期间旧内容保持显示；失败保留旧内容、错误走各包既有 error 槽；晚到的旧答案按选择键丢弃。worktrees 的提交详情页不接——文件钉死在那一提交，内容不可变
- 三包字典各加 `action.reload`（zh 重新加载 / en Reload），PREVIEW_KEYS 覆盖测试机械保证三命名空间双语齐全

## Unreleased —— capability-catalog：rc.1 的按模式能力面读取恢复（host-016 适配漏网）

- **修 rc.1 适配漏网**：rc.1 的 `@deepseek-ai/dsh-agent-preset-registry` 删除了 `standingKeyFor(id)`，换成租约式 `acquireScope(id?)`——内部走 `retain()`，未知 preset 抛 `agent-preset/not-found`、坏 preset 抛 `agent-preset/invalid` 带诊断，**租约用完必须 async dispose**（否则 generation.users 泄漏，preset 卸载后 scope 永不回收）。capability-catalog 的 `resolvePresetScope` 只探旧面，rc.1 上 100% 落入「无 roster」静默回退：`snapshotAt` / `snapshotFor` / `modeFaces` 与按 preset 投递全部读成全局层且不盖 preset 戳（3093 实测，roster 本身健康）
- 修复走**双线探测**（`packages/capability-catalog/src/preset-scope.ts` 新导出 `acquireStandingScope`）：0.1.5 的无租约 `standingKeyFor` 优先，缺失时用 rc.1 的 `acquireScope`；`ResolvedPresetScope` 新增可选 `dispose`，所有消费点 try/finally 释放——`collect` 整段 body 包 try（`catalogSnapshot` 改 `return await`，释放不抢在指纹正文加载前）、`catalogScope` 获取即放（租约只挡「卸载且零占用」的回收，活 preset 的 scope 不受释放影响，与 0.1.5 无租约键同语义）、scoped-delivery 的 `resolveKey` 读完 key 即放。释放失败只记日志不砸读；strict/降级措辞两线逐字一致（`agent-preset/not-found` / `agent-preset/invalid` 的 message 直接进既有措辞）
- 232 测试绿（+6：rc.1 臂的读取盖戳 / 租约恰好释放一次 / 无 key 租约由解析器自放 / broken·unknown 的 listing 降级与 fingerprint strict 抛错 / 双面 roster 下 0.1.5 臂优先；scoped-delivery 真注册表下租约面投递 + 每 preset 释放一次）

## Unreleased —— I5 · T59：子 dsh 的权限边界是作用域目录里的一个文件

- `@khorsheed/dsh-local-agent-dsh` 新增配置键 `permissions`（`read-only` / `workspace-write` / `danger-full-access`）：供给时多写一层生成 patch，**覆盖** `sandbox-policy` 的 `mode` 与 `user-approval` 的 `policy`（两者按 `dsh-base` 自己的 `permission-presets` 表配对）。不写这个键就一层都不写，子 profile 的 patch 与从前逐字节相同——宿主上现存的每个作用域仍是 `workspace-write` + `ask`。同时导出 `permissionBoundaryLayer` 与 `readSubProfilePermissions`
- 修 I5·T39 的缺口 G14：**容器单元里 dsh 选手没有 shell**。镜像既无 bubblewrap、Landlock 探针又报 `unusable`，沙箱按设计 fail closed，于是每一笔 `bash` 拿 `SANDBOX_UNAVAILABLE`；无头子 dsh 没有审批通道，模型那一次受认可的升档重试也只拿到「no approval channel is available」。根因不是这两条，而是**没有任何东西决定子 dsh 的边界**——这一家此前没有权限旋钮，冻结决策 3 在四家里缺一个执行点
- `@khorsheed/dsh-local-agent-dsh` 的 `effectiveSettings` 开始报 `sandbox`（配了才报）；`@khorsheed/dsh-eval` 把它映射进条件词表：`danger-full-access` → `unrestricted`，其余档位原样返回，缺位仍为 `null`。条件的 `permissions` 一行判 ERROR，所以声称 `unrestricted` 却仍在约束子 dsh 的作用域从此写不出 lock
- `dsh-web-eval` pack 钉 `permissions: danger-full-access`，与 codex 的 `sandbox`、claude 的 `permissionMode` 并列。**这条 pin 与容器路径是一对**：要在宿主上直跑阶段一二，先改回 `workspace-write`。两条 dsh 条件的 `home.sha` 随之改变，需重新 provision 并抄回

## Unreleased —— I5 · T34：起草实验的一个动词，三个面

- `@khorsheed/dsh-eval`：新增服务面 `draftExperiment(request, {session})`——把「写 `plans/<名称>.json` + 写它引用的新条件 + validate」并成一次调用，文件落进会话绑定题库工作树的透传区（`plans/` 与 `conditions/`），不 commit、不覆盖已有文件。新条件一律从现有条件**复制**再改点名的六个字段（harness / model.declared / scope / preset / permissions / reasoning.effort），改零个字段会被拒；复制后 `home.sha` 一律置空、换 harness 时 `harness.version` 置空、`notes` 换成出处行。validate 不过的 plan 照样落盘——它就是「草稿」。配套 `draftOptions` 给表单填选择器（题集 → 题目 / 阶段 schema）
- `@khorsheed/dsh-eval` Remote 加 `newExperiment` / `draftOptions` 两个带会话的动词；客户端的「实验室 › 新建实验」从占位变成真表单（ui-spec §五的字段全在，题目 / 条件 / 阶段都是多选，「新建条件」是复制表单），保存后跳到该草稿的计划审阅页。**启动仍不在这张表单上**：能起 run 的只有计划审阅页的「批准并启动」与 `/eval run`
- `@khorsheed/dsh-eval-tool` 的 `tools: all` 从四个工具变五个：新增 `eval_plan_draft`，与表单走同一个服务面动词，所以人建的草稿与 agent 建的草稿是同一份文件、落进同一个列表。这是这一行唯一的写，理由与其它写类动词不给的理由是同一条——草稿是文件不是动作，批准 / 登录 / provision / 终评一个都没挪位（ui-spec R1）
- `dsh-web-eval` pack 随包装 `eval-planning` 技能到 `$DSH_HOME/skills`

## Unreleased —— 单实例多模式 M4'③：mission / datasets / eval 工具行拆分

- 三个新伴生包（0.1.0）：`@khorsheed/dsh-mission-tool`（12 个 mission 工具 + `tool:mission` 段；`tools`: all / read / none）、`@khorsheed/dsh-datasets-tool`（8 个 datasets 工具 + `datasets:tools` 段；`tools`: all / read / authoring / none）、`@khorsheed/dsh-eval-tool`（3 个只读 eval 工具 + `tool:eval` 段；`tools`: all / none）——只注册工具与提示词段、不发布服务、不声明 `dsh.bundle`（依赖安装仅可解析、不自挂载），由各 agent preset 的 `agent.cordis.yml` 按名引用；core 缺席时记一条日志后静默不注册
- **BREAKING**（`@khorsheed/dsh-mission` / `-datasets` / `-eval`）：三个 core 不再在 profile 根注册模型工具、不再贡献工具提示词段，`tools` 配置键从 core 移除并搬到伴生行（迁移两条：装伴生包 + preset 引用该行）；服务 / CLI / slash / Typert Remote / 会话 tab 全部不变。工具定义工厂经各 core 新增的 `./tool` 子路径导出，伴生包零复制复用业务逻辑
- 任务 tab（mission）与数据集 tab（datasets）按 preset 组合自隐（M3'③/M3'④）：当前会话的预设组合里有对应伴生行才注册，读不到组合数据 fail-open，「有页签没有工具」的空体按钮不再出现
- 评测包的 `eval` 预设接管原先挂在 profile 根的按域档位（`mission-tool: read` / `datasets-tool: authoring` / `eval-tool: all`），`profiles/web-eval/cordis.patch.yml` 不再给三个 core 写 `tools`；三个伴生包加进该 pack 的成员清单与源码模式的 `UNPUBLISHED_DIRS`（profile 的 `autoInstallPeers: false`，peer 不会被自动安装）。dev 的 dev preset **刻意不引用**这三行——三个 core 不在它的成员清单里，缺行会让整个 preset 报 broken
- 修复一处观察：标准模式会话的拼装提示词此前带 mission / datasets / eval / Agent Teams 四段（2026-09-11 session-aabca0ed 轨迹为证）；拆分后标准模式恢复干净默认

## Unreleased —— 单实例多模式：工具行拆分（worktrees ① + room ②）

- 新伴生包 `@khorsheed/dsh-worktrees-tool`（0.1.0）：模型可见的 `worktrees` 工具按会话授予——只注册工具、不发布服务、不声明 `dsh.bundle`（依赖安装仅可解析、不自挂载），由各 agent preset 的 `agent.cordis.yml` 按名引用；core 的服务缺席时静默不注册
- 新伴生包 `@khorsheed/dsh-room-tool`（0.1.0）：同形态的 room 工具三件套（`room_invite` / `room_task` / `room_message`）按会话授予；工具定义工厂（`roomInviteTool` / `roomTaskTool` / `roomMessageTool`）经 core 的 `./tool` 导出零复制复用
- **BREAKING**（`@khorsheed/dsh-worktrees`）：core 不再在 profile 根注册该模型工具（迁移路径见包 CHANGELOG/README）；工具定义工厂 `defineWorktreesTool(service)` 经 `./tool` 导出供伴生包零复制复用
- **BREAKING**（`@khorsheed/dsh-room`）：core 不再在 profile 根注册 3 个 room 模型工具（迁移路径见包 CHANGELOG/README）；room 服务/成员 UI/Remote 不变
- worktrees 徽标显隐默认判据改读官方 `pluginInventory` preset 组合数据（组合里有工具行则显示），`visiblePresets` 保留为手动 override，数据不可得 fail-open
- room 会话 chrome（「邀请 agent」chip +「成员」tab）按同一判据自隐（M3'②）：组合无 `@khorsheed/dsh-room-tool` 行则隐藏，读不到 fail-open，已是 room 的会话始终保留；成员 tab 走注册层隐藏（注销条目，不留空体按钮）
- dev 场景包新增开发模式 preset（`profiles/dev/presets/dev`，官方 standard 为底 + 三家委派工具行 + worktrees 工具行 + room 工具行），install.sh/update.sh 负责卸进 `$DSH_HOME/.agent-presets/dev`
- 0.1.5-rc.1 活体验收通过：A3/B1/C1/C2/D1/D3 + M4'② room 行活挂载（3299 实例，截图 `docs/screenshots/m4-*.png`）

## 2026-09-10 —— 0.2.0 波：宿主 0.1.2 适配（BREAKING）

- 10 个已发布插件齐发 0.2.0：ankh-guard、context-guard、file-preview、message-timeline、message-tools、session-title-edit、taskpilot、ui-file-preview、ui-shortcuts、whalesong
- **BREAKING**：minHost 地板整体前移至宿主 `0.1.2-rc.1`（client-runtime 移除 / Session API 更名 / ui-primitives 强制 labels 等）；宿主 `0.1.0-rc.6` ~ `0.1.1-rc.2` 的用户停留在 0.1.x 线（ankh-guard / file-preview 末版 0.1.1，其余末版 0.1.0）
- 各包适配明细见各自 CHANGELOG：message-tools 走 `snapshotEvents` + `SessionSeq` 品牌化、whalesong blocked 铃改订阅 `uiSession.pendingInteractions`、message-timeline 改 `useChat` 单座席、ui-file-preview 的 external-open 按钮在 0.1.2 隐藏、taskpilot 历史 loader 走 `remote.session` follow/page 等
- ankh-guard 另携两项新能力随波发布：进程内 `requestRestart` 触发缝 + boot 代际浏览器刷新；preflight 快照跳过 socket/FIFO 与顶层 `scratch/`（home 快照不再因运行时条目拒绝，慢复制提前警告）

## 2026-08-27 —— local-agent 家族：设置卡片 + live 热切 + token 流式收尾

- **设置卡片**（提案 2026-08-26-local-agent-live-settings-card）：每个 provider 在 设置 → 插件 → 插件配置 自带一张卡片（认证 + live 开关 + 输出粒度，说明收 ⓘ 悬浮），live 切换即时生效、进行中的轮不打断；卡头状态点一眼可见授权状态。独立「本地 Agent」设置 tab 同步撤除（M3），认证管理全进卡片。
- **工具名对齐**：委派工具改为官方模型面向名 `subagent_codex` / `subagent_claude_code`（官方行出厂禁用，patch 加 disable 兜底）。
- **token 粒度流式收尾**：四家统一——settle 合成一条最终消息打在流式同 (turn, step)，无重复渲染、无悬挂「已停止」。
- **凭证可靠性**：kimi 凭证空壳哨兵（备份 + 自动恢复 + 归因日志）；claude 认证探测改为先同步 keychain 并认可 refresh token 有效期。
- **镜像修复**：四家折叠层全量 persistence append 撞 seq 契约导致 offset 不推进的问题全部修复。

## 2026-08-23 —— 补丁：ankh-guard / file-preview 0.1.1

- 修复随包 skill "目录可见、调用即炸"（宿主 load 时校验注册 `source` 字段，之前未传）；两包各发 0.1.1，附真实 SkillRegistry 往返测试

## 2026-08-22 —— 第一波：dsh-web-basic 成员首发

- 10 个插件首发 npm，统一 0.1.0：ankh-guard、context-guard、file-preview、ui-file-preview、message-tools、message-timeline、session-title-edit、taskpilot、ui-shortcuts、whalesong(message-tools 此前内部迭代至 0.4.x，公开线从 0.1.0 起）
- local-agent 家族（7 包）member-channel 适配收尾中，第二波整体发布
- datasets / lab / mission 为孵化中在途工作，不在发布线
