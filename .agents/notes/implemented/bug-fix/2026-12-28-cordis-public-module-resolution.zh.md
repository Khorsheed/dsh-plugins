# Agent Note: 通过包导出解析 Cordis

Status: implemented

## Problem

GitHub 必过的 `gates` 在 `scripts/migrate-plugin-session-records.spec.ts` 失败，原因是它直接引用宿主检出的 `vendor/cordis/lib/index.js`。干净的宿主构建不保证生成这个路径，因此本机有旧构建产物时通过，CI 却失败。迁移 CLI 也有相同假设。

## Decision

迁移 CLI 和测试都改为按包名解析 `@deepseek-ai/cordis`。仓库已声明这项依赖，公开导入已验证能创建 Cordis Context。宿主特定的 Session 实现仍从选定的已构建宿主加载，继续验证真实宿主的持久化行为。

## Alternatives considered

- **在 CI 补建 vendored Cordis 产物**：否决。测试应消费包的公开入口，不应依赖某个检出中偶然存在的生成路径。
- **缺少 vendor 文件时跳过迁移测试**：否决，这会掩盖可移植性问题并丢失真实迁移覆盖。

## Consequences

CLI 和测试不再依赖本机残留构建产物来获取 Cordis，同时仍显式使用宿主的 Session 持久化实现，保留真实读回与 Zstandard 帧检查。

## Testing

运行仓库标准的 `pnpm test:scripts`、双语一致性和仓库卫生检查，再运行 GitHub 必过的 `gates`。此前失败的 WebGL 检查继续由 Game 包测试独立覆盖。
