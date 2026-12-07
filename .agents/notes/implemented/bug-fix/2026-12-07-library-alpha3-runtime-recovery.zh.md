# Agent Note: 让图书馆相关包继续在 alpha.3 生产宿主上运行

Status: implemented

## Problem

3080 生产宿主仍运行 DSH 0.2.3-alpha.3，而另一处 alpha.4 迁移工作尚未完成。一次全量 alpha.4 适配把图书馆、学习套件、画布及共享手写内核的兼容下限改成 alpha.4，却没有改变它们的实现。部署后，宿主禁用了 `library`、`library-tool`、`canvas` 和 `canvas-agent`，学习界面整体消失，尽管这些代码此前一直能在 alpha.3 上运行。重复 `include:library` 的警告并不是能力消失的真正原因。

## Decision

只把 `@khorsheed/dsh-library`、`@khorsheed/dsh-learning-suite`、`@khorsheed/dsh-canvas` 和 `@khorsheed/dsh-client-ui-handwriting` 的兼容声明恢复为 alpha.3，同步包元数据、README 兼容章节和包清单。这些包的当前实现没有使用 alpha.4 专属能力，测试与 scoped 构建也继续通过 alpha.3 宿主校验。随后按标准 3080 流程部署 library 和 canvas，使被禁用的行重新挂载。另一处 alpha.4 迁移及其他包保持不动，本次不修改重复的 `include:library` 配置。

## Alternatives considered

**立即把生产宿主升级到 alpha.4。** 否决：那是影响面更大的独立宿主迁移，而用户明确要求现有 alpha.3 部署先恢复可用。

**授予精确版本兼容豁免。** 否决：豁免只会掩盖声明错误，不能证明这些包确实兼容 alpha.3。

**整体回退 alpha.4 适配。** 否决：会丢弃无关迁移工作，只需要对三个运行时包和共享源码内核做局部修正。

## Consequences

图书馆、学习套件预设、画布及其共享手写代码可在 alpha.3 上重新挂载，同时保留宿主的版本防护，不宣称任何 alpha.4 专属能力。生产宿主以后升级到 alpha.4 时，这些声明必须与进行中的迁移统一复审，不能各自独立提高。

## Testing

图书馆 300 项、画布 585 项、共享手写 38 项测试通过，scoped 构建、library 面板检查及仓库卫生检查通过。生产恢复只有在标准部署 preflight 与重启 canary 通过，且启动日志不再报告这些行因版本被禁用后才算完成。
