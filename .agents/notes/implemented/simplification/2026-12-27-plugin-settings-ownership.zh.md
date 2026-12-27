# Agent Note: 插件设置按包和组件归属

Status: implemented

## Problem

本机 Agent 委派、压缩提醒时机和开发机连接三个社区设置界面注册为独立的 `plugins.item` 卡片，但它们的所属插件已显示在「已安装」里。重复入口模糊了归属。此前的 plugins.item 方案也不适合 local-agent 核心：它没有可供命名空间门控发现的 volatile 配置字段。

## Decision

保留现有设置组件，只调整注册席位：

- Collaboration 注册 `plugins.bundle.config`，键为 `@khorsheed/dsh-collaboration`。
- Context Guard 注册自己的包键，并在 `plugins.row.config` 注册 `@khorsheed/dsh-basic#context-guard`。
- Local-agent 注册自己的包键，并在 `@khorsheed/dsh-bundle-local-agent`、`@khorsheed/dsh-dev-suite`、`@khorsheed/dsh-eval-suite`、`@khorsheed/dsh-gamedev-suite`、`@khorsheed/dsh-video-suite` 上分别注册 `local-agent` 组件键。

所有携带者都显式申报在 `dsh.references`，不增加依赖或跨插件运行调用。未被渲染的键没有用户可见影响，独立安装仍保留包级设置页。四个 provider 包保留旧版 local-agent 核心的回落。

## Alternatives considered

- **保留独立的 plugins.item 卡片**：否决。该席位表示官方插件，而这些设置已经有所属的社区包或组件行。
- **只注册家族 bundle 的键**：否决。local-agent 核心还属于四个模式包，Context Guard 也支持独立安装。
- **改用按 subject 匹配的详情 section**：否决。现有行级席位已经提供组件身份、配置入口和设置页。

## Consequences

三个独立卡片消失，设置归入对应包或组件页面，开关和设置共享同一导航上下文。携带者名称必须与套件组合同步；清单和注册测试固定这组关联，不引入运行依赖。

## Testing

真实 SlotRegistry 测试固定 local-agent 和 Context Guard 的直接安装键、所有受支持的组件键及 fiber 拆除。Collaboration 的客户端测试固定包级注册和摘要渲染。三个包均使用标准 build 与 test 命令。

## Related

- [经 plugins.item 呈现 bundle 成员设置](../bug-fix/2026-10-18-bundle-member-config-card-via-plugins-item.zh.md)：此前的 provider 回落，以及本次重新处理的行级归属限制。
- [单张 local-agent 家族卡](../feature/2026-10-20-local-agent-family-card.zh.md)：包/组件设置继续复用的 provider 分节注册表。
