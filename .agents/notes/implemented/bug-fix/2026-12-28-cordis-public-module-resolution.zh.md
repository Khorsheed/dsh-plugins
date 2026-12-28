# Agent Note: 通过包导出解析 Cordis，并为脚本测试提供宿主路径

Status: implemented

## Problem

GitHub 必过的 `gates` 在 `scripts/migrate-plugin-session-records.spec.ts` 失败，原因是该工作流步骤没有提供 `DSH_HARNESS`。测试回退到 `/home/user/code/deepseek-harness`，这是开发机默认目录，并非 CI 准备好的宿主检出。本地运行时显式传入了该变量，掩盖了工作流配置缺口。

## Decision

在 `.github/workflows/ci.yml` 的 `Script tests` 步骤中补充 `DSH_HARNESS`，并在 `check-workflow-refs.spec.ts` 中加入回归断言。迁移 CLI 和测试也改为按包名解析 `@deepseek-ai/cordis`，不再依赖 vendor 生成路径。仓库已声明这项依赖，公开导入已验证能创建 Cordis Context。宿主特定的 Session 实现仍从选定的已构建宿主加载，继续验证真实宿主的持久化行为。

## Alternatives considered

- **只替换 vendor 路径**：否决，这不完整。下一个宿主模块仍会因缺少环境变量而失败，因此 CI 必须提供真实检出，同时使用 Cordis 的公开入口。
- **缺少 vendor 文件时跳过迁移测试**：否决，这会掩盖可移植性问题并丢失真实迁移覆盖。

## Consequences

CLI 和测试不再依赖本机残留构建产物来获取 Cordis。脚本测试工作流现在为所有宿主持久化模块提供真实检出，保留真实读回与 Zstandard 帧检查。

## Testing

运行仓库标准的 `pnpm test:scripts`、双语一致性和仓库卫生检查，再运行 GitHub 必过的 `gates`。此前失败的 WebGL 检查继续由 Game 包测试独立覆盖。
