# Agent Note：官方 Connectors 清单

Status: implemented

[English](2026-12-13-official-connectors-discovery.md) | 中文

## Problem

宿主 0.3.0-alpha.1 已提供官方连接器安装、自定义服务器清单、带 revision 的启停、凭据、OAuth 与环境处理。能力目录已有凭据声明和逐工具授权，但独立维护服务器清单会与官方组合状态漂移。File Preview 拥有持久产物与历史页面，官方正文渲染器不能替代整个页面。

## Decision

官方 `connectors` 服务存在时，能力目录读取 `watchServers` 的首份完整清单并关闭 watcher。启停重新读取当前 row id 和 revision，调用 `setServerEnabled`。只有官方能力缺席才使用旧启停写入；官方清单不可用不会静默授权旧写入。

官方行映射到既有读取模型。迁移保留旧凭据引用，env、header、URL 中形似密钥的值只以脱敏形式返回。工具元数据与逐工具授权仍归社区。官方配置行的连接生命周期与旧 Settings 迁移标记分开记录，协调器不会把新发现的服务器回滚。没有同等过滤接口前，官方新增行的逐工具禁用明确拒绝；旧迁移服务器保留回退。只有官方清单提供行时，快照才报告 `discovery: 'official-connectors'`，旧快照作为回退。新增、删除与逐工具迁移在本波继续走既有桥。

File Preview 保留共享正文层。官方所选渲染器支持行号时，已使用官方源码导航。官方文档页没有同等的持久产物模型、Shell 写入采集、冷历史回放与 diff 视图，因此本波没有按等价能力退役渲染器。

## Alternatives considered

- **同时维护两份服务器清单。** 否决：配置编辑会让启停与凭据状态互相矛盾。
- **立即删除全部旧 MCP 代码。** 否决：旧宿主仍需要它，既有桥在本波还负责新增、删除和逐工具迁移。
- **用官方文档页替换 File Preview。** 否决：会重复此前被否决的持久历史与文件动作丢失，尽管官方正文渲染器本身可用。

## Consequences

官方组合负责服务器发现和启停，社区授权不被抹除。旧宿主回退保留。本次不升级基线、不部署生产、不发布。

## Testing

宿主测试覆盖官方新增行、带 revision 的启停、旧凭据引用继承、URL/env/header 脱敏、清单不可用回退及工具授权模型。全部 324 项包测试通过。验收实例同时组合官方 Connectors、能力目录和 File Preview，创建真实本机 MCP fixture，执行禁用、重新启用并发现三个工具；页面也显示三个工具。File Preview 250 项通过，另有 1 个既有条件跳过。提交前要求包构建与分发检查通过。
