# 宿主大版本迁移 Playbook

> 2026-09-10/11 的 0.1.2 → 0.1.5-rc.1 迁移全流程实录 + 可复用清单。每次宿主大版本切换照此办理；新一轮迁移结束时把新踩的坑补进来。

## 阶段 0：侦察（不动代码）

1. **钉只读检出**：把目标宿主版本 clone 到 `~/code/deepseek-harness-<版本>`（钉 tag、装好依赖、构建好 lib）。主检出 `~/code/deepseek-harness` 是 3080 的生产检出，迁移期间不碰——它有看门狗守护，且凭证绑定 HEAD。
2. **读 delta 出盘点矩阵**：官方新能力清单 → 逐包定四类去向——**结合**（用官方新能力增强）、**开做**（官方终于支持的能力）、**换接口**（自绘改官方槽位/API）、**退役**（官方原生覆盖）。UI 归位决策（哪些进右栏、哪些留会话区）在这个阶段拍板，不要留给实现期。
3. **登记缝台账**：`docs/upstream-seam-registry.md` 记录每个「我们想要但官方没有缝」的点；迁移结束时重核哪些缝可以退役。

## 阶段 1：基线与逐包适配

1. **基线提交先行**：peer/devDeps 指向新宿主线、cordis override——一个独立 commit（参照 bb04c84）。`verifiedHost` 前移；`minHost` 默认保持，只有实现依赖与声明下限的真实运行测试共同证明需要更高版本时才提高。此后所有包在这个基线上适配。
2. **逐包适配**，每个 break 一个 commit；带 `!` 标记 breaking。
3. **宿主面优先**：gen-typert → tsc → tsdown 的构建序不能乱（客户端 tsc 消费生成的 remote 类型）。
4. 全程 `DSH_HARNESS` 指向钉版检出，不是主检出。

### 适配期陷阱（这波实踩，按概率排序）

| 陷阱 | 症状 | 解法 |
|---|---|---|
| cordis inject 祖先链 | 嵌套插件里 `sub.slots` 抛「without inject」，cordis 回滚整个 fiber，已完成的注册被带走（bfd6a87） | 嵌套插件能用的服务 = 自己 inject ∪ 祖先 fiber inject；要么父插件声明，要么直线化注册 |
| `ctx.get` vs 属性访问 | `ctx.remote.xxx` 被 inject 闸挡，服务探测静默失败（fd1059d） | 可选服务探测用 `ctx.get('remote.xxx')`，或嵌套 plugin + inject |
| notify 只唤醒 inject 声明者 | 可选服务「后到不激活」 | 探测后注册必须用嵌套 `ctx.plugin({inject: [...]})` 形态 |
| Typert Remote 加可选参数 = breaking | 客户端 arity 校验按声明参数个数，单参调用当场抛（195982e，四个 provider 授权卡片全灭） | 给 Remote 方法加参数时同步改全部调用方；回归测试钉住参数个数 |
| 会话记录是 released format | 插件写进 source 的扩展成员被下一代迁移器拒收（34e88d4） | 不写规格外成员；已污染的历史数据用 `scripts/repair-session-source-op.ts` 修复 |
| 新增官方传递依赖未钉版 | 既有 pins 全覆盖只代表当时；新依赖按 release-age 落到旧 RC，lockfile 出现混合类型面 | `minimumReleaseAgeExclude` 与 `overrides` 同时补包并重生成 lockfile；逐版本 grep 旧线，不能沿用旧清单直接收尾 |
| Desktop/浏览器二进制缺失 | Electron worker 或 Playwright 报 executable 不存在，功能代码无关 | 单独跑 Electron `install.js`（可用官方 `ELECTRON_MIRROR`，保留 SHA-256 校验），并按 CI 安装匹配版本 Playwright Chromium；缺二进制不得记为跳过或通过 |
| 客户端构建记录缺失 | 分别跑 `build:lib` / `build:web` 后代码正常，但设置页没有 Current version 行 | 与 CI 一样跑宿主根 `pnpm run build`，让 `writeClientBuildRecord` 生成完整构建记录；不能用跳过版本断言掩盖 |

### 0.2.3 alpha 系列专项清单

- **逐标签锁定整套底层组合**：alpha.1 = Cordis 4.1.0 + Loader/Include/Group 1.1.0；alpha.2 = Cordis 4.2.0-alpha.1 + 三者 1.2.0-alpha.1；alpha.3 = Cordis 4.2.0-alpha.2 + 三者 1.2.0-alpha.2；alpha.4 = Cordis 4.2.0-alpha.3 + 三者 1.2.0-alpha.3 + Cosmokit 1.10.0-alpha.3 + Schemastery 3.20.0-alpha.3。除 dsh 包外还要审计这些 vendor 包和所有新增传递依赖。锁到旧 Loader 时，registry 根导入会出现 `EntryValidationError` 导出缺失；不要把它误判为官方类被删除。
- **alpha.4 先拆 Session 类型与运行时**：`dsh-session` 只保留接口、事件与 surface 谓词；`Session`/`SessionStore` 实现、`appendPluginRecord`、`pluginRecordOf`、`foldSurface`、`validateSessionLog` 等到 `dsh-session-store`。Agent 组合还要挂 `dsh-session-data-persisted`；直接嵌入时用 `ctx.sessionData` 创建/打开数据，再 `ctx.sessions.prepare(data, …)` 或 `Session.fromData`。公共函数参数用 Session 接口，构造类另起本地别名，避免私有成员名义类型冲突。已有自管持久化写句柄的镜像会话可用 `ArraySessionData` 走新构造，避免另开 writer；不得为图省事制造第二个写入所有者。测试可用仓内 `build/session-test.ts` 的薄 fixture，但生产代码不得导入它；真实 Store 旁挂 `PersistedSessionDataService`。
- **alpha.4 的 Remote 与授权同步迁移**：`session.modelCatalog`/`initializeDefaultModel` 改 `models.catalog`/`initializeDefaultModel`（Host 服务为 `modelController`），`canOpenWorkspacePath`/`openWorkspacePath`/`workspacePathApplications` 改 `desktopFiles.canOpen/open/applications`。同步修改 access policy 的 `models/*`、`desktopFiles/*` 字符串与错误码，不能只改客户端调用。
- **alpha.4 产品能力分批评审**：会话活动、聊天选区/用户动作、普通会话续跑、IM、远程执行环境、Office、SessionData/SessionQuery 与 `workspace-changes` 各自独立验收；官方一次性子代理、live-only 变更摘要、单根文件树不等于社区整包替代。四类去向见 [alpha.4 能力盘点](../.agents/notes/proposed/architecture/2026-12-06-host-023-alpha4-capability-review.md)。
- **使用可运行的公开入口**：preset projection 优先从 registry 根导出读取。`src/session.ts` 虽被 exports 暴露，Node 不会剥离 `node_modules` 下的 TypeScript，旧 typert 也拒绝非相对 `.ts` 导入，不能拿它当运行时捷径。alpha.1 根入口的传递依赖损坏时，只回退到同包已编译的 `lib/types/session.js` 以保留真实 preset；seam 台账要求官方提供 `./session` 后删除这条内部路径回退。
- **分线构建浏览器产物**：alpha.1/2 使用 React 18、tool-executor 和结构性 store 的内联副本；alpha.3/4 使用 React 19、tool-registry 和共享 store 平台模块。四版都使用 `meta.stylesheets`，它不是 alpha.3 独有接口。每版分别清理 `tsbuildinfo`、安装、构建、测试、打包，不能用另一个版本外推。
- **会话扩展事件改为插件记录**：新写入使用 `appendPluginRecord()` 和 `plugin:` 前缀，并设 `ignorable: true`；只在业务读取边界还原旧内存事件名，不再扩展 `KNOWN_SESSION_EVENT_TYPES`。`snapshotEvents()` 不是插件业务历史的同义词：官方日志校验读取它，业务断言使用自己的记录还原函数。挂载 SystemPrompt 的测试组合先注册真实 projection registry；会话列表夹具补 `projectionsBySession` 与 `binding`，PTC 结果使用 `output`，工具 ID 用 `brandString` 构造。
- **Zstandard 按真实帧边界解压**：Node 24.22 能解压拼接帧，从每个 magic 位置截断再拼接会重复历史。应扫描帧头、块大小和校验尾部，逐帧解压。JSONL 包根没有公开这些函数，S26 请求独立 `./zstd` 入口，不能导入 TypeScript 源码或把内部编译路径当稳定接口。
- **历史数据只离线迁移**：先停机并复制存储，再运行 `DSH_HARNESS=<对应版本检出> pnpm exec tsx scripts/migrate-plugin-session-records.ts <离线副本目录> <全新输出目录>`。工具只处理已知的 v4 纯日志扩展事件，保留序号、载荷和 Zstandard 帧；它拒绝原地覆盖、已有输出和破损帧，并逐个用真实宿主读取器验收。未经用户明确选择，不对真实数据运行，不做启动时自动迁移。
- **产品能力不与升版捆绑删减**：Context Lens 保留全部现有能力，只读新记录格式，等待与真实 Trajectory 比较；SideChat 未发布，已独立删包，后续重新规划；MCP 单工具禁用未迁移前继续走原连接器，不能为了换官方管理器丢掉策略。
- **后续独立接入**：官方 IM core + Room 通知策略、低权限 SSH 执行与证据采集、Office/文档工具、显式隐私选择的云端语音、eval/lab 的 Schedule 观测投递。SSH 不等于沙箱或远端进程监督，SDK 也不等于已有 wire 级取消；这些都不能借“官方已有”直接关闭原有保证。完整决定见 [0.2.3 迁移笔记](../.agents/notes/implemented/architecture/2026-11-30-host-023-alpha-adaptation.md)。

## 阶段 2：集成验证实例（link: 全量挂载）

1. mktemp HOME + 官方 npm 工具链（`npm i -g` 风格的临时目录）+ 手写 profile 骨架（三件套：package.json 空 deps + bundles 清单、cordis.patch.yml、pnpm-workspace.yaml 带全量 `@khorsheed/*` → link: overrides）。
2. 凭证注入：从正式 HOME 拷 `.credentials.yaml` 和 settings.yaml 的 llm 段，免重复登录。
3. Playwright MCP 活体驱动——截图落 `.playwright-mcp/`（gitignore 覆盖），用完删。
4. **验收即修**：用户反馈循环在这个实例上跑，绿了才准进 3080。

## 阶段 3：上 3080（tarball + 门禁）

1. **基线切换**：主检出 `git reset --hard dsh-v<新版本>` + pnpm install + build。此刻起 3080 处于「旧进程 + 新 profile」过渡态，页面会坏——这是流程固有窗口，不是故障，watchdog 不管（进程健康），别慌。
2. **新包先 `plugin add`**（进 bundles），dep-only 家族成员（如 dsh-headless）显式加进 deps（deploy 脚本的 guard 拒绝非依赖包——这是设计）。
3. `pnpm deploy:3080 --package …（全量）`。已知坑：
   - **GEN_TYPERT_ONLY 作用域不含家族依赖会 TS2307**——deploy 列表必须带上家族 core（如 local-agent）。
   - 改动过源码结构的包先 `rm -rf lib` clean rebuild，否则 pack-dist 的 stale-types 门拦你。
   - **跨宿主版本会改变绑定的 dsh install anchor**（`apps/cli/package.json` 的 sha256）：`deploy:3080` 会检测此漂移并自动走事务式 `reconfigure --on-failure restore-previous`，逐字段复用当前 launch spec 并刷新绿色凭证。不要改成无门禁重启或手动 `configure-launch`；launch spec 缺必需字段时必须停下，按手册中的手动兜底流程处理。凭证有 10 分钟保鲜期。
   - **0.2.0 起官方有 peer 兼容闸**（2026-09-29 实踩）：宿主跨线（0.1.x→0.2.0）时，peer range 不覆盖新线的**已装**插件会被逐一禁用（boot 日志 `disabling profile plugin row`），组合残缺会让 canary 永远等不到全绿。两个合法出口：全量重部署（peer 已前移的包，首选）或 `dsh plugin --profile web allow-version <pkg>@<ver> --dsh-version <new> --accept-risk` 逐个豁免。**清单必须取整份启动日志的全量禁用行**，只看尾部会漏一半（本波 28 个里漏了 11 个，多烧一小时）。豁免按精确版本钉，后续重部署新版本自然脱离豁免。
   - **宿主检出升级后 `deploy:check-links` 必报死链**：profile 的 node_modules 里指向 checkout 内部布局的符号链接随版本布局变化失效（ENOENT）。照检查器提示备份路径映射后删除即可（本波样本在 `$DSH_HOME/scratch/stale-links-*.txt`），删完复检再过。
   - **浏览器交接需要开着的标签页**：cutover 的 canary 含页面 ACK；无人开着实例页面时 system-open 兜底只有约 9 秒窗口，ACK 不到就连 target 一起回滚（target 本身 readiness/canary 全过也照滚）。部署前让人把 3080 开在一个标签页里。
4. 门禁后验收：check-env、canary、`dsh plugin add` 冒烟、以及用户活体点一遍。

## 阶段 4：发布与收尾

1. **CI 基线与 prod 同切**（本波教训：主 gate 钉在旧线 = 证明的是昨天的世界；forward lane 跟 `dist-tags.next`，不跟会腐烂的 `alpha`）。
2. npm 发布照 [publishing.md](publishing.md)：版本只发已发线（未发包跟整合包波次）、pack 后 `tar -tzf` 验结构、**家族/pair 包的 peer 边由 pack-dist 按成员版本重写——版本线必须对齐**（file-preview/ui-file-preview 的 ^0.3.0 教训）。
3. git tag `<短名>-v<版本>` + GitHub Release + `pnpm release:status` 重录 + push（人协调）。
4. 清理：临时 HOME/工具链实例、mission 完成的 worktree、scratch 截图；ankh-guard 发版后跑镜像同步。
5. 重核缝台账与上游提案（docs/upstream-proposals/）：哪些缝官方已补、哪些缺陷报告该发。

## 数据安全红线

- 会话/凭证数据在 `DSH_HOME`，插件 tarball 部署不触碰——但**直接修数据文件时必须先备份再原子写**（write tmp + rename）。
- 会话日志是串接 Zstandard 容器，**第一帧必须恰好是 header 行**；整文件单帧重写 = 结构性损坏。修数据用现成的 `scripts/repair-session-source-op.ts` 的模式（帧扫描 + 宿主自己的校验器验收 + 备份）。
- 看门狗会把 checkout 回滚到最后一次证明过的良好启动——被守护的检出里不要留未提交工作。
