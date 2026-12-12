# Agent 与任务活动分组验收 — 2026-12-13

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-alpha1-waves` · 宿主线：`0.3.0-alpha.1` 与独立活动分组原型 `6d5247451ff`

## 环境

- 官方回退实例：`http://127.0.0.1:52268`，宿主提交 `741a7ae1a55f`，未修改官方检出。
- 统一视图原型实例：`http://127.0.0.1:53620`，基于同一提交的独立上游分支，不表示官方已接受或发布该接口。
- 两个实例均使用隔离的临时 DSH_HOME、隔离工作区、受控 CLI 提供器与可回放初始化消息，不连接真实模型或生产 3080。验收令牌不写入本文件。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| Agent 身份 | Room 成员与直接委派各出现一次，名称可读，不把 Room 成员重复算成另一种 Agent | 通过 | 原型面板 Agent：`tester`、`Acceptance external run`；不再出现“本机 Agent 运行 / 后台 Agent”两个业务分类 |
| 任务归组 | Room 工作与原生后台命令归入任务，Agent 与任务不混用身份 | 通过 | 原型任务组同时有 Room 执行与 `acceptance background job`；原生子代理、后台作业、共享任务也接入同一接口 |
| 原生归并 | 同一外部成员的静态与实时记录去重，来源 Slot 与释放生命周期保留 | 通过 | `activity-groups.client.spec.ts` 与 browser-plugin 共 22 项通过；直接界面观察、移除回退、并列 Agent/task ID、旧活动与冲突检查均覆盖 |
| 成员跳转与停止 | 能打开成员，停止走真实取消通道 | 通过 | 未出现 `subagent descriptor is corrupt`；直接委派经两次键盘确认后为“空闲” |
| Room 完成 | 执行完成后显示 done、用量和结果 | 通过 | `Completed …` 返回后，Room 执行与任务均为“已完成”，显示 `12 tok` |
| 文件行导航 | File Preview 将合格的源码行请求交给官方预览 | 通过 | 官方 `ui-sidebar-documentpreview` 打开 `acceptance.ts`，第 8 行标记实际出现，文件包含 `const eighth = 8` |
| 官方回退 | 未打原型补丁的 alpha.1 不因新增元数据出错 | 通过 | 官方实例中两个外部 Agent 正常运行，Room 与后台任务正常显示；旧分栏 ID 仍可用 |
| 插件构建与测试 | 三个受影响包构建、测试及打包 | 通过 | Local Agent 653、Room 799、File Preview 250；另有一个既有条件跳过；`pack-all-dist --only local-agent,room,file-preview` 三个 tarball 验证通过 |
| 宿主构建与检查 | 原型完整构建、聚合类型检查与原生相关测试 | 通过 | `build:artifacts` 9 阶段、`build:check` 2 阶段通过；ui-subagent、ui-jobs、ui-agent-team 测试通过 |
| 仓库门禁 | 图标、脚本、双语、插件约定与卫生 | 通过 | 图标生成及一致性检查、脚本测试、双语配对、`check:plugins`、`check:hygiene --all` 均通过 |

## 卡住的地方

- 首次冷启动 Room 出现过一次 `Receiver must be an instance of class Session`。随后单独 Room、直接委派后 Room、包含后台任务的完整序列均成功，未再复现；没有据此修改产品代码，原因未证实。
- 合成提供器的通用成员历史页仍可能报 `session/follow` 的 `request` 校验失败。本波只确认成员跳转不再出现 descriptor 损坏，不据此声称真实 CLI 的完整成员历史已验收。
- 完整原生归并依赖上游分组接口；官方 alpha.1 只验证兼容回退。没有部署 3080、发布 npm 或提前进行基线升级。
