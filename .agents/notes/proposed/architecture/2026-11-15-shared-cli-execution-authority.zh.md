# Agent Note: 将分享权限贯穿外部 Agent 执行

Status: proposed

## Problem

已验收的统一入口管理的是自有宿主。把 Room 分享给独立用户属于另一种权限边界：参与者必须保留身份、只看到获准的 Session/项目，并在权限结束后失去后续执行资格。复用入口的 owner 凭据会抹掉这个边界。

在宿主 `38a6a5c965a`（0.2.2-rc.3）上，官方分享策略和原生工具上限尚不能建立完整的外部 CLI 旅程。`view` 和 `write` 是文件系统执行档位，都可能驱动受限的原生 Session；`view` 不是旁观角色。write 工具集包含受限的原生文件编辑，但不包含 `bash`、`subagent` 或 `room_invite`。选中插件 Remote 接口只会在该接口声明的资源上授予调用资格，不会把原生工具上限施加到接口启动的子进程。

## Proposal

自有宿主切换继续使用现有原生页面承载方式。独立参与者执行须通过明确的宿主权限契约：请求公开的第三方排队执行集成，携带可信 principal 和分享/资源身份，在实际准入时（包括重启恢复）重新校验权限，并公开取消及过期信息，不把调用者转换为 owner。外部提供方必须给出可强制执行的范围约束，工作目录或提示词要求不构成隔离。

参与权与文件系统档位分开：旁观者不能提交或停止原生 Session 及插件任务，编辑者可以操作显式分享的 Room 和成员 Session。认证继续使用官方身份提供方/Relay，不在官方策略旁另装 `share-viewer` 策略；权限服务对每种 principal 只允许一个策略。

项目授权由项目所属插件负责。分享 Session 不等于授权全局项目目录或任意 `projectId` 读写。显式分享子会话可使用现有 owner API；若采用自动纳入新成员，须同时验证父会话归属及 Room 的持久成员关系。

### 已验证改动与剩余工作

- 普通 Room 输入现保留可信 Gateway principal，重试指纹绑定身份，并串行化重叠接受。见[实现记录](../../implemented/feature/2026-11-15-room-participant-authorship.zh.md)。
- 成员 Remote 声明子 Session 资源，多成员订阅声明每个子会话，输入框读取当前子会话授权。见[实现记录](../../implemented/bug-fix/2026-11-15-member-session-access.zh.md)。
- `packages/local-agent/tests/participant-access.spec.ts` 使用真实 Gateway、上游策略及夹具授权状态，证明子会话隔离和下一次调用的撤销，并记录当前档位/工具差异；它没有证明真实 Relay 登录、活动流取消或排队执行撤销。
- CLI 成员输入还需在账本及提供方镜像中持久传递作者，扩展现有账本/恢复路径时须保留主线的句柄释放及重新附着修复。
- 项目目录过滤及项目权限检查仍属于插件工作。当前 game Remote 包含只接受项目 ID 的方法，向全局开放它们不是项目授权。
- 尚未提供完整参与者实例供用户验收。已验收的 4296/4297 和生产 3080 保持不变。开发位于 `codex/collaboration-participants`，基于最新本地主线并合入已验收原生旅程。

### 源码证据

只读上游检出包含 `experimental/liveshare/src/host/viewer-access-policy.ts`、`fork-policy.ts`、`shared-tools.ts`、`share-host.ts` 及 `api/remote-access/src/index.ts`。分享宿主在自己的原生 `agent/pre-step` 路径刷新授权并重新检查访客输入，而插件触发的 CLI 回合走 local-agent 独立执行账本及准入路径。现有 `local-agent/src/container.ts` 仅向调用方给定的容器运输 `docker exec`，不建立或验证分享特有的挂载、授权或生命周期。

## Alternatives considered

**复用 owner 的目标凭据或开放全部插件接口。** 这样可以跑通演示，却绕过身份、项目边界及旁观语义，不能作为参与者实现。

**把 `view` 当旁观，把 `write` 当无限制委派。** 当前上游策略及工具词汇明确不是这种语义，回归探针记录了区别。

**另造 Relay/身份系统或私有宿主分叉。** 这会重现用户想避免的追基线成本，也违反上游只读约定。本地协议夹具可以提供验证证据，但不是正式认证。

## Acceptance criteria

两个独立认证的人使用原有 Room 与子会话输入框，通过同一个持久 CLI Agent 接续开发同一真实项目。旁观者不能提交、停止或修改。未分享的 Session、子会话及项目仍不可访问。重连不重复已接受任务；撤销终止活动访问，并在执行前阻止排队/恢复任务。参与者操作不借用入口 owner 凭据。自有宿主原生切换及保留的验收实例继续可用。

## Risks

所需执行权限集成尚无确认的上游交付。归属及资源声明可独立推进，但单元/Gateway 测试通过不能宣称多人整体验收通过。真实 Relay/TLS 验收仍待用户提供服务，Desktop 继续后置。
