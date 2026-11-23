# Agent Note: 子代理拒答全链路保持为模型结果

Status: implemented

[English](2026-11-23-subagent-refusal-outcomes.md) | 中文

## Problem

宿主可以用 `CONTENT_REFUSED` 结束模型轮次，也公开了子代理 `stopReason: 'refusal'`，但两条 dsh 委派传输都把它压成普通错误。stdout 或最后一条助手草稿可能随后作为部分输出附到父级工具错误里，评测则会把基础设施重试预算花在换一套基础设施也无法改变的拒答上。

## Decision

live dsh 把原生错误码映射为 `{stopReason: 'refusal', output: [], diagnostic}`。exec 在进程退出后读取对应的子 dsh `turn/end` 事件并采用相同映射；绝不从 stderr 或 stdout 推断拒答。原生事件和父侧子会话日志保留草稿供审计，委派结果与家族工具则不让它回到父模型输入。其他 provider 的拒答结果在工具边界同样不附部分输出。

共享镜像关闭器把拒答轮写成原生 `error / CONTENT_REFUSED`，而非 `UNKNOWN`。live 与 exec 在自己的关闭路径中保留原始拒答消息和错误码。服务错误、空输出、取消与超时维持原有结算行为。

评测把 `refusal` 与其他非 completed 结果分开处理：写入 `model-refusal` orchestrator 注解和报告字段 `refusal`，格子停在拒答阶段，不调用 mission 的基础设施重试。人工仍可以填写明确原因和类别后重跑。判官拒答写入 `judge-refusal` 并丢弃该样本，不进入解析失败重试。拒答格不计入生命周期通知里的「全部完成判定」。

## Alternatives considered

**把拒答当作普通 provider 故障。**否决：这会误导父模型与评测，可能重放拒答草稿，还会自动重复同一个模型结果。

**从 stderr 文本或进程退出状态推断拒答。**否决：两者都不是稳定的拒答契约。exec 消费原生 Session 事件；日志不可读或来自旧宿主时保持原错误路径。

**为拒答阶段合成提交或判定。**否决：没有可校验或评判的阶段输出。运行报告如实记录模型结果，不推进状态机，也不强行归档或释放。

## Consequences

这一行为依赖宿主原生拒答错误码和子代理停止原因词表，不要求修改现有配置或模型工具。没有 `CONTENT_REFUSED` 的旧宿主保持原错误路径。评测运行报告新增可选字段，历史报告仍可读。人工重跑语义不变。

## Testing

回归覆盖带拒答草稿的 live、从真实 Session JSONL 夹具读取的 exec、家族工具不附部分输出的边界、原生镜像错误码，以及评测拒答与普通错误的重试分野。包级构建和测试、rc.5 运行验收与仓库门禁随本批交付记录。

## Related

- [宿主 0.2.2-rc.4 与 rc.5 适配](../process/2026-11-22-host-022-rc5-adaptation.zh.md)
