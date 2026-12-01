# Agent Note: 成员模式工具识别作用域批处理注册器

Status: implemented

## Problem

在宿主 0.2.3-alpha.3 上，协作间 Codex 成员能列出游戏工具，但打开、读取和发布都返回 `ToolBatchExecutionError`。alpha.3 的注册器用 `getAll` 替换 `schemas`，并移除了 `executable`，但执行仍要求批处理请求。成员桥接只适配了列表，仍传入不含 `calls` 的旧版单调用对象，因此调度器在 `toolCalls.map` 抛错，尚未进入游戏工具。

## Decision

工具服务提供作用域注册器的 `getAll` 或 0.2.2-rc.1 注册器的 `executable` 时，`PresetToolHost` 选择批处理请求。两者都没有时保留旧版单调用请求。三种宿主使用同一个作用域成员、访问检查、取消信号和结果转换方式。

## Alternatives considered

**遇到批处理错误就换请求重试。** 不采用：这类错误不能保证工具体尚未执行；重试可能重复执行发布等写操作。改为在派发前选定请求形状。

## Consequences

协作间成员重新拿得到游戏工具自身的结果。修复不需要改动游戏项目、版本状态或宿主。

## Testing

`packages/local-agent/tests/mode-tools.spec.ts` 挂载真实宿主作用域注册器，注册三个内存中的游戏模式测试工具。修复前能列出工具，但执行报 `ToolBatchExecutionError`，内层是 `Cannot read properties of undefined (reading 'map')`；修复后三个工具均返回测试结果。已有的模拟注册器继续覆盖旧版单调用与 rc.1 批处理请求。
