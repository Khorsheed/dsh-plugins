# 开发流程：worktree 纪律、mainline 职责与协作规则

本仓库多人/多 agent 并发开发。本文定义三个角色、三条路径和一组冲突规则。发布与机器操作细节见 [ops.md](ops.md);本文管"人和分支怎么协作"。

## 角色

| 角色 | 谁 | 职责 |
|---|---|---|
| **插件开发者** | 各 agent(每人拥有自己的包) | 在**自己的 worktree** 开发;自测;合并回 main 后自助上 3080 验收;配合基线迁移确认自己的包 |
| **mainline 维护者** | kimi-code(实例守护者) | main 与官方线的兼容性:devDeps/lockfile/overrides/供应链排除列表;harness 检出与 vanilla 跟进;CI 健康;**整合验证**(全量 build+test);npm 与整合包发布;冲突裁决与共享状态(profile、凭证)健康 |
| **human(协调者)** | 用户 | push 节奏、发布波次拍板、跨 owner 争议的最终决定 |

mainline 不是审批者:开发者自己跑流程上线,mainline 不逐包审批;mainline 的写控制只在三处——**main 的基线文件**(lockfile/pnpm-workspace.yaml/共享脚本)、**npm 发布**、**整合包**。

## 改动认领纪律

复盘/评审产出的行动项经常横跨多个包。认领规则只有两条:

- **包内行为改动归 owner。** 某个插件的运行时行为(日志、读数、降级路径、skill)要改,由该包的 owner 实现并随自己的发布线走——别人发现了也不上手改,把需求连同证据交给 owner(例:"check-env 加 skill 读数"归 ankh-guard owner 顺其 8.10 发布)。
- **共享层改动归 mainline。** 门禁脚本、CI、打包/部署工具、docs/ 流程文档、基线文件,由 mainline 维护;任何人发现共享层的缺口(比如自检少一个方向)都可以提,但实现由 mainline 统一做,避免五个人给同一个 checker 加五种风格。

发现者的工作是**把缺陷描述到可执行**(根因、复现、建议修法),不是替 owner 写码。例外:阻塞级修复(prod 起不来、全仓构建红)任何人都可以先做最小修复再通报——但事后必须通知 owner 复核。

## 三条路径

### 1) 开发路径(默认):worktree → main → 3080

1. **worktree-only 开发**:功能代码只允许在各自 worktree(worktree/分支)里写;主工作区不做功能开发。mainline 维护者同样遵守——基线/发布类工作可以在 main 直接做(那本就是 mainline 的职责),插件功能绝不在主工作区写。
2. worktree 内自测:包级 build+test 全绿(邻居的在制品红色状态不影响你:`GEN_TYPERT_ONLY=<你的包>`)。全量构建的 gen-typert 有保鲜缓存,输入或产物有变才会真生成(强制重生成:`GEN_TYPERT_FORCE=1`)。
3. 合并回 main:**先在 worktree 里 `pnpm gate` 全绿**,再合。gate 跑的是 CI 里本地可复现的那一部分,外加两个专门补盲区的检查器(见下)。
4. 上 3080:合并后回到本地 main,确认 `HEAD` 与本地 `main` 一致且所有目标包路径干净,再运行 `pnpm deploy:3080 --package packages/<你的包>` 自助完成(源码前置闸→构建→打包→刷新→凭证→preflight→按闸重启→canary)。**只有这条流程能写 profile。** 未提交在制品只去 lab;紧急例外见 [ops.md](ops.md) 的源码前置闸。
5. 验收观察期(默认 3 天无相关事故)后进入 npm 波次。

### 2) mainline 路径(持续):跟踪官方线

官方每发一版,按 playbook 推进(以 rc.8/0.1.1 两次实战固化):

1. API diff(子代理逐包对比 .d.ts,分类 breaking/additive)→ 命中面排查
2. 基线文件:devDeps 升线、lockfile 重生成、供应链排除列表按 lockfile 实解重写、prerelease 合并冲突用 overrides 钉版
3. 全量 build+test 绿 → 更新标注(minHost 地板不动的原则、verifiedHost 推进、README Compatibility)
4. harness 检出与 vanilla 升线 → preflight → 按闸重启 3080
5. 落 Agent Note(含 playbook 增量)并通报

### 3) 发布路径(波次):3080 → npm → 整合包

- npm 由 mainline 按波次统一发布(独立包成熟一波发一波;local-agent 家族按依赖序同发;整合包最后)。发布动作照 [publishing.md](publishing.md) 自查清单。
- **整合包由 mainline 拥有**:成员增删与版本 bump 由 mainline 管理,因为每个包既要单独验证也要在整合里一起验证,单点 ownership 才落得动。
- push 到 GitHub 由 human 协调(现状不变)。

## 合并前的门禁:`pnpm gate`

CI 只在推 main 时触发,而**推由 human 一事一议拍板**——所以 CI 的反馈天然稀疏。`pnpm gate` 是让这件事仍然安全的东西:合并回 main 之前在自己的 worktree 里跑,全绿才合。

```sh
pnpm gate          # 日常:CI 里本地可复现的全部步骤
pnpm gate --full   # 额外用 act 在 Docker 里跑真实 workflow(覆盖冷装层)
```

**CI 有三步本地复现不了**,而事故恰恰爱长在那里:

| CI 做的事 | 本地为什么不同 | gate 怎么补 |
|---|---|---|
| 冷装 `pnpm install --frozen-lockfile` | 本地 `node_modules` 是热的,pnpm 记着历史审批 | `check:builds`——扫出带 install 脚本的依赖,要求每个在 `allowBuilds` 里有明确取值(`true`/`false` 都行,**没有取值**才是红) |
| harness 检出钉在 CI 的 tag | 本地检出通常领先若干 guard checkpoint 提交 | gate 第一步打印两边的 ref,不一致就出声(**只提醒,不阻断**) |
| workflow 自己是否自洽 | 本地根本不跑 workflow | `check:workflows`——断言 workflow 里引用的每个脚本/npm script 真的存在 |

两个检查器都是事故换来的(2026-09-01 那次 CI 三连红),各自的 spec 里冻着当时的复现用例。`--full` 用 `act` 把真实 workflow 在容器里跑一遍,是唯一能本地复现冷装的手段;它需要 Docker 与 `brew install act`。

### CI 验两条宿主线

`ci.yml` 有两个 job,分工不同:

| job | 宿主线 | 阻断吗 | 覆盖什么 |
|---|---|---|---|
| `gates` | **稳定线**(钉 tag,当前 `dsh-v0.3.0-alpha.1`) | **是** | 全部 13 步 |
| `next-compat` | **前瞻线**(动态跟随 npm 的 `next` 分发标签) | **否** | 只跑 install + build + test |

`next-compat` 刻意不阻断:前瞻线随时可能被上游变红,而**一道别人能随手弄红的必需检查,大家很快就学会无视它**——被无视的门禁保护不了任何东西。它的作用是报告:哪个包只在一条线上能跑,在基线迁移**之前**就看得见,而不是迁移当天才发现。

它动态跟随 `next` 分发标签而不是钉版本,因为钉住的预发布几天就腐烂(0.1.5 那波 `alpha` 标签停在 alpha.2,rc.1/rc.2 走的是 next/latest),一个测试着没人再适配的宿主的 job 会悄悄失去意义。

**镜像 `--check` 故意不在 gate 里**:镜像漂移归 mainline 修(同步需要镜像仓的推送权),不该挡住包 owner 合并。CI 保留这道门禁。

## 验收记录放哪

整合包与插件的实测证据放 `docs/acceptance/`,一次验收一个文件;格式、理由与三段式模板见 [docs/acceptance/README.md](acceptance/README.md)。一句话版本:**证据进 `docs/acceptance/`,决定进 Agent Note**——前者不受 note 格式与双语门禁约束(但受 hygiene 约束),后者照常。不放 `packages/<name>/` 或 `profiles/<name>/`,那里会被同步进公开镜像仓。

## 推送与分支保护

- **开发基线是最新本地 HEAD,不是 origin/main。** push 由 human 一事一议,所以本地 main 几乎总是领先远端——其他 agent 未推送的提交就堆在本地 main 上,那才是最新基线。开工前 `git fetch origin` 后看 `git status -sb`:`behind 0` 是常态,直接以本地 HEAD 为基开工,此时 `git pull --rebase` 是空操作、拉不来任何新东西;`behind > 0` 说明远端出现了本地没有的提交——**不要机械 `git pull --rebase`**,它会把共享检出里全部未推送提交(包括其他 agent 的)逐个重放,冲突会落在别人的提交上;报给 human/mainline 协调重基。worktree 从本地 main HEAD 切出,天然站在最新基线上。
- **push 由 human 一事一议**:AGENTS.md 的「never push unilaterally」不变。mainline 在每批合并后申请推送,并在推送后盯 CI、修组合层的红。
- **main 的保护目前在本地**:GitHub 对免费账户的私有仓拒绝 protected branch 与 ruleset(两个接口都答 403),所以「禁止强推、禁止删除 main」由 `.githooks/pre-push` 兜着(随 `pnpm hooks:install` 生效)。**仓库转 public 后应在服务端开启真正的分支保护**,届时这个 hook 退化为本地快速回声。
- **推送节奏是这套设计的前提**:冷装那层永远只有 CI 能验,所以 CI 是最后一道网——网可以稀疏,但不能一周才收一次(2026-09-01 的三连红攒了 378 个提交才暴露)。

## 冲突规则

1. **共享 index 是公共区**:暂存(git add)只放自己路径;提交只带自己路径(`git commit -- <paths>`);发现别人暂存的文件,不提交、不回滚、不清理——那不是你的。
2. **共享检出里不做回收性操作**:`git reset`(任何模式)、`git clean`、`git checkout --`/「discard changes」都会抹掉别人**未提交**的工作——2026-10-18 一个 agent 收口 merge 前的 `git reset` 把另一个 agent 已写未提的脚本卸出索引,紧随的清理把未跟踪文件删掉,最后靠 `git fsck --lost-found` 的悬空 blob 才完整捞回。要清理只清自己创建、确认无主的文件;别人的未提交文件保持原样(同规则 1)。自己的防护只有一条:绿了就提交——committed work exists in git,未提交的工作在共享检出里随时可能消失。
3. **基线迁移期的合并窗口**:mainline 推进官方新版本时,开发者**继续在 worktree 干活、暂缓合并**;基线落地(mainline 通报"基线绿")后再合并、再上 3080。这样基线迁移与新功能开发天然不冲突——就像本次 0.1.1 期间各包照常推进。
4. **repo 级安装收敛**:主工作区的 repo 根 `pnpm install` 容易因并发把官方包解析出多个 peer 变体(模块增强身份错位,报 `constraint 'never'`)。遇到先 `pnpm dedupe`,不行删 lockfile+node_modules 重装;频发时由 mainline 统一收敛一次并提交。
5. **deploy 互斥**:`deploy:3080` 自带 pid 锁,两个部署不会撞车;profile/凭证/preflight 状态由 mainline 定期巡检。
6. **基线变更的通知义务**:基线迁移导致某插件源码被改(如 rc.8 的 4 个包)时,mainline 必须在 Agent Note 里点名该包,owner 拉取后确认并基于新基线开发;未触及源码的包由 mainline 用全量 build+test 机械证明,不逐个打扰。
