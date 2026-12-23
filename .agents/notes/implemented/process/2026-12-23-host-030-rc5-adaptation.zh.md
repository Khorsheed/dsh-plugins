# Agent Note: 宿主 0.3.0-rc.5 适配

Status: implemented

[English](2026-12-23-host-030-rc5-adaptation.md) | 中文

## Problem

社区兼容基线停在 `0.3.0-rc.2`，npm 则在 `next` 发布 rc.5、在 `latest` 发布 rc.4。中间 RC 改变默认桌面权限并增加公开接口，只更新部分 override 可能混用宿主线，也可能把与实际评审不同的 SideChat/Agent/Session 组合误判为已验证。

## Decision

钉住精确的 `dsh-v0.3.0-rc.5` 标签（`42235f1263a2`），从该宿主的全部公开包生成 override 与 release-age 例外：442 个库包加 CLI 和 Web frontend，共 444 项。Cordis、Loader、Include、Group、Cosmokit、Schemastery 分别使用 `4.2.1`、`1.2.1`、`1.10.1`、`3.20.1`。`@opentelemetry/api` 保持 `1.9.1`。

CI 与发布工作流使用同一 RC.5 标签。RC.5 依赖闭包是主基线；RC.4 做一次独立的同版本兼容复验；RC.3 不做专项认证。Quote 的可选 SideChat peer 为 `>=0.3.0-rc.2 <0.4.0-0`，每条宿主线分别把它解析到与该线 Agent、Session 相同的版本，避免把精确 RC.5 peer 混进旧组合。

社区宽 peer 范围和所有有证据的 `minHost` 不动。已声明 `verifiedHost` 的 48 个包全部推进到 RC.5，并同步现有的中英文 Compatibility 文案。Eval Suite 中文 README 原先过期的验证行一并纠正。Mobile 与 Collaboration 在真机和多宿主实体验收前继续不写 `verifiedHost`。

基线不包含产品接入或整包退役。[RC.5 能力盘点](../../proposed/architecture/2026-12-23-host-030-rc5-capability-review.md)分别登记 CUA-MCP、应用预览覆盖层、宿主提问期限、native 工具准入、部分退役与所有未关闭接缝。Personal Workbench 保留按需 CUA API 指南，Room 保留补答卡；TaskPilot 已有无描述和转后台任务覆盖，无需迁移。

## Alternatives considered

**把 Quote 的 SideChat peer 精确钉到 RC.5。** 否决：官方 SideChat 要求 Agent 与 Session 同版本，精确声明会排除 RC.4 组合。有限范围加每条宿主线独立的精确 lock 才能同时避免混版并覆盖两条线。

**认证每一个中间 RC。** 否决：RC.4 已包含带入 RC.5 的 CUA、提问和 SideChat 源码，RC.5 新增差异仅涉及 shell，且社区消费方已有覆盖。一次独立 RC.4 复验加主 RC.5 复验已提供有效证据，无需重复认证 RC.3。

**把所有包的 `minHost` 提高到 RC.5。** 否决：本基线没有在生产社区代码中引入 RC.5 独占 API。`verifiedHost` 记录新审计，旧下限仍有效。

**把桌面接入与退役并入适配。** 否决：桌面授权、屏幕覆盖层与新产品行为需要独立验收。基线只包含依赖、报告、文档与验证改动。

## Consequences

锁文件不含 RC.2 或旧 Cordis 解析。兼容报告显示 48 个 `current`，只有 Mobile 与 Collaboration 因各自验收原因保持 `behind`。没有 `minHost` 变化、产品行为变化或整包退役。

444 项钉版由宿主标签重新生成，不维护部分手写清单。RC.4 复验使用自己的闭包，不改写主 RC.5 锁文件。本适配不附带生产部署、npm 发布、镜像同步或分支推送。

## Testing

- 精确 RC.5 宿主完成全部 11 项构建门禁。社区工作区删除 TypeScript 增量缓存后，对该宿主完成递归构建与完整包测试。
- 插件独立性、工作流引用、构建脚本声明、Agent Note 格式/分类与双语一致性均通过。兼容报告与 manifest JSON 检查通过。
- Quote 的有限 SideChat 范围在主锁文件中解析到 `0.3.0-rc.5`；其构建与全部 112 个包测试通过。
- 完整 `pnpm gate` 的 17 个步骤全部通过，包括脚本测试、全仓 hygiene、文档门禁与 44 个插件 tarball 校验。
- 精确 RC.4 宿主同样完成全部 11 项构建门禁。独立的干净 RC.4 锁文件不含 RC.5 解析，SideChat、Agent、Session 均为 `0.3.0-rc.4`。同一社区源码对该宿主完成递归构建与完整包测试；Quote 的构建与全部 112 个测试也在该线通过。
