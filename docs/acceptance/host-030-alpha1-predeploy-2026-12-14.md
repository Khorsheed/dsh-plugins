# 0.3.0-alpha.1 部署前验收（2026-12-14）

## 范围

- 宿主适配基线：main `04250c5dc0dda66a953116303937da33b132c64a`。此前完整 `pnpm gate` 的 17 步、全仓测试和 43 个 tarball 检查已通过。之后根据实际体验追加了 Canvas 选区动作修复，单独验证并提交。
- 宿主：官方 `0.3.0-alpha.1` 工作树。
- 部署前，3080 为 `0.2.3-alpha.4` 且未安装官方 SideChat。后续已完成升级，结果见下节；未 push、未发布 npm。
- 完整实例的安装修正只涉及被忽略的验收脚本 `packages/quote/scratch-acceptance/merged.ts`，不改共享安装器，因此未为该夹具修正重复全仓 gate。后续 Canvas 生产源码修复按包重新构建、测试，并进行真实选区验收。

## 验收安装修正

原脚本错误地把全部递归依赖的 `cordis.patch.yml` 拼入一个临时总包，既把成员工具的 `./agent` / `./tool` 行错误地根级授予所有模式，也让插件页只剩临时总包和被误选中的能力提供包。

现脚本保持正常安装语义：

- 直接安装并启用 10 个社区套件，成员仍是传递依赖，成员自己的 patch 不自动启用。
- 不再生成 `dsh-full-predeploy-acceptance` 或 `dsh-merged-predeploy-acceptance` 临时插件。
- 官方 `exec-host` / `exec-host-local` 安装为能力依赖，由验收 patch 挂行，不作为可安装插件选中。
- Reader 固定正文使用 `linkEntryId(source.id)`，不再把来源 ID 误当文章 ID；启动时直接读回正文检查。
- 安装器也从选定的源码根目录加载，避免传递依赖落回验收 worktree 的旧 `lib`。启动时比较 Canvas 输入构建与实际解包内容，旧 bundle 不得进入浏览器。
- `dsh-web-scaffold-defaults` 是宿主测试启动器自动生成的配置项，不属于社区交付物，也不会部署到 3080。

## 已验证证据

- 插件页实际显示资产管理、基础体验、多 Agent 协作、开发机连接、开发、评测、游戏开发、学习、剪辑、写作 10 张社区套件卡片，均有正常名称和说明；没有临时总包及两个执行能力包的异常条目。
- 启动时读取真实 `pluginManager.listBundles()` 与 `pluginInventory.list()`，确认上述社区套件均安装、启用，且游戏、Reader、Canvas、Canvas Novel 的工具行没有在 profile 根级启用。
- 标准模式会话：右栏没有“游戏开发”或“灵感空间”。
- 游戏开发模式会话：出现“绑定游戏”和“游戏开发”，游戏工作台可以打开。
- 学习模式会话：出现“灵感空间”和“图书馆”，固定文章可以打开并显示两段正文。
- 聊天 Quote：运行 `/quote-demo` 后选中固定回复，出现社区竖向菜单；引用到官方侧边对话后，草稿出现社区引用标签。
- Reader Quote：选中文章正文，出现社区竖向菜单；引用到官方侧边对话后，草稿显示“引用「社区引用验收文章」”。
- Canvas Quote：标准模式的实际菜单只有“引用到当前会话 / 引用到侧边对话 / 复制”；写作模式保留“存为画布卡片”，点击后实际打开画布。Canvas 构建与 36 个测试文件、586 项测试通过。
- Lab：真实执行受管 Node 成功，macOS 上不受支持的受限执行按预期拒绝；结果 `managedNode: true`、`confinedRefused: true`。
- 浏览器出现的 `/open-in-app/apps` 404 来自未配置“打开应用”能力的验收宿主，不是本次插件异常。

## 人工验收入口与步骤

本地 URL 和登录 token 只在会话中发送，不写入仓库。`dsh-mobile.lvh.me` 指向本机，不是公网地址；本次未建立公网隧道。

1. **插件清单**：打开“插件”，检查上述 10 张社区套件卡片。保留的 `dsh-web-scaffold-defaults` 仅是测试启动器配置项。
2. **模式边界**：新建标准模式会话，运行 `/quote-demo`，右侧不应出现游戏或灵感空间；新建游戏开发模式会话，应有游戏工作台；新建学习模式会话，应有灵感空间和图书馆。
3. **聊天引用**：在标准会话选中 `/quote-demo` 的固定回复，菜单不应出现“存为画布卡片”；使用“引用到侧边对话”，确认官方侧栏和社区引用标签。再建写作模式会话，同一动作应保留“存为画布卡片”，不能只修成全局隐藏。
4. **文章引用**：学习模式打开“灵感空间 → 社区引用验收文章”，选中正文并引用到侧边对话，确认标签为“引用「社区引用验收文章」”。文章原始地址故意使用不可达的 `example.test`，正文由固定验收数据写入，不要点“重新抓取”。
5. **远程连接**：打开设置的官方远程连接，检查设备配对/登录流程；社区只保留隧道入口，旧 ConnectPhone 页面和旧接口已删除。

## 3080 部署结果与后续边界

- main `2b183ef3a44c8a696de6e159a4e2c01e72318025` 已部署 44 个需要更新的社区包及官方 `@deepseek-ai/dsh-client-ui-sidechat@0.3.0-alpha.1`。官方包通过 `--official-package` 以 `pnpm pack` 保留身份，没有社区重打包或改名。
- 完整 17 步门禁的构建、全仓测试和 43 个 tarball 检查通过；main 最终一致性检查 `gate PASSED`。官方 SideChat 的 81 项测试和真实隔离部署 preflight 通过。
- 初次 reconfigure 因旧 watchdog 不存在而拒绝。通过官方 `supervise` 恢复受管启动后，同一 reconfigure 完成：`launch-cutover.json` 为 `ready`，canary `pass`，宿主版本 `0.3.0-alpha.1`，watchdog 正常监督。
- 真实生产 `dump-config` 已核对：SideChat 启用，游戏/Reader/Canvas/Canvas Novel 工具行不根挂，写作、游戏、学习 preset 分别保留各自授予。
- 实际 profile 显示 10 张社区套件卡及官方“侧边对话”卡，元数据正常；没有验收临时包、执行能力包或 `dsh-web-scaffold-defaults`。Quote、Mobile、Reader 没有已退役桥接，Canvas 使用按会话授予的 Quote 动作。
- 自动化浏览器能打开官方“连接到此 Host”登录页，但没有登录态。**登录后的实际 Quote、模式菜单、历史会话和用户自定义设置尚未由自动化验收，需由用户登录后体验，不声称完整界面已通过。**
- dump-config 另暴露历史自定义配置警告：`llm-deepseek` 与 `ui-shortcuts` 的模块名不匹配，相关自定义配置被跳过；若干旧工具行/已退役行不存在，其中部分是原注释明确允许的历史停用项。后续已按用户确认完成迁移：DeepSeek 改用 API-key 模块、`imageMaxBytes` 改为 `imageTargetBytes`，保留四个别名；删除失效的鼠标覆盖，保留官方侧栏快捷键。修改前已备份 profile patch。
- 迁移后的结构检查和组合 preflight 通过，watchdog 重启后 `ready`、canary `pass`。最小真实模型请求因启动 shell 缺少相应凭据而未完成，未读取或修改凭据，不能把真实模型回复记为已通过；由用户在已配置的模型页面中验收。
- 未执行 npm 发布或 git push。临时预验收实例可以停止，3080 保持 watchdog 运行。

## 会话面板与分支图标的区别

- 会话面板默认的列表按钮来自官方 `ui-session-panel`；有活动时，官方 toggle 可以按活动来源显示不同图标和计数，不是一个固定的“人数”按钮。
- 原生子智能体活动使用官方 `ui-subagent` 的 agents 图标；Local Agent 的外部运行活动使用社区补充的 agents 图标。Room 的 users 图标是 `92f82a47d` 为房间成员活动注册的社区图标，表示成员运行，不是人类用户数量。
- `main +1 −0` 是 Worktrees 的分支变更徽章：`main` 为分支名，数字是新增/删除行数，未提交和已提交变更加总，悬停可拆分；不是 Agent 数、用户数或 ahead/behind 提交数。
