# Agent Note: Room 排队与 live 执行插话

Status: implemented

## Problem

Room composer 隐藏了宿主队列 dock，只留下只读预览。用户既不能编辑或删除排队文本，也不能把它送入正在运行的成员轮次。可用的队列还必须保留开头的 `@member`：dispatch 解析会从提示词中移除这个标记，因此只展示 dispatch 文本会丢失目标成员。各 provider 的能力不同，所以统一的插话动词不能把取消后重跑或一次性 prompt 冒充为原生 steer。

## Decision

- **一个展示层，两个所有者。** `RoomQueueStrip` 同时渲染原生 inbox 行和 Room 的人类 delivery，但没有统一队列存储，也不持久化视图模型。原生行使用会话作用域的官方 `conversation.updateQueue`；Room 行使用新增的 `updateDelivery` Remote。后续轮次仍由 `localAgent.run()` 和成员 ledger 负责。多条默认显示计数标题；单条只有队列图标、原文和操作。没有 provider 头像、能力徽章、execution id 或吸收阶段。操作使用宿主 `Tooltip`、`InlineEditor` 以及 queue/edit/trash/send/check/close/chevron 图标。`sync-icon-artwork` 兼容当前宿主 `productIcon` 目录，在旧宿主所需的自包含 SVG 模块中保留原图形、描边、默认尺寸与宽高比。
- **预览与提示词分开。** `replayDeliveries` 从原始 `user/message` 生成 `preview`，保留 `@` 前缀。`room/delivery-state.edit` 同时替换下一次准入的文本与预览，但原 dispatch 不可变。只有 `queued` 行出现。编辑和删除通过 journal 状态收敛；插话被接受后立即离队。
- **插话加入当前执行，而不是重启。** `LocalAgentRegistry.registerExecutionSteer` 只在 live 轮次注册 provider 闭包。`steerExecution` 校验准入时执行记录的 parent 和 child，不依赖稍后才生成的 delegation record，并返回原执行的 settlement。Codex 发送带 `expectedTurnId` 的 `turn/steer`；Claude 发送带 `priority: 'next'`、human origin 和 delivery key `uuid` 的 streaming user frame；DSH 使用家族 headless 的 `turn/steer`，只接受当前轮次。幂等 key 抑制重复提交，settle 后注销。Kimi 和所有单次 exec 不注册能力，保持排队。
- **Room 以引用加入。** 接受的 delivery 记录 `state: 'running'` 和 `steerOf: { runId, executionId }`，共享原执行 settlement，不产生第二个 execution、run 卡或 speech。`view`、`behindCore`、`recover` 通过 `steerOf` 对账；`journalCore` 只结算加入的 delivery。同一项的并发点击共享一次插话尝试。不支持或已经停止运行则退回普通队列。
- **原生 DSH 使用宿主 loop。** 显式插话调用 `agent.steer`，不调用 followup。房间补充上下文走 `agent.inject`，用户原消息走 steer，避免重复用户文本或人为创建房间执行。房间 extras 与队列文本编辑保持分离。
- **沿用宿主偏好，不另造策略。** composer 通过公开可选的 `configForms` 服务读取官方 `ui-conversation` 设置，缺席时默认排队。普通 Enter 和主按钮使用该偏好；可插话目标的 Cmd/Ctrl+Enter 取反。空草稿时快捷键按顺序处理可插话项目，原生与 Room 可以混合；不支持的行继续显示。未修改宿主源码，也未复制私有策略。

## Alternatives considered

- **一个队列服务和一份持久化队列。** 否决：会复制宿主 inbox 与 local-agent ledger，引入恢复所有权和迁移风险。这里只统一视觉投影。
- **取消当前执行并带新文本重跑。** 否决：会打断工具状态，伪造插话。因此 Kimi 与 exec 只排队。
- **整体嵌入官方 QueueDock。** 否决：它是 feature plugin 组件，不是公开共享控件，而且富内容会绕过或掩盖 Room 开头的 `@member`。这里复用宿主服务、primitives、图标、设置和视觉规则。
- **接受后保留“吸收中”。** 否决：transport 接受不代表模型已消费，再增加状态只会制造噪音，没有可操作的新信息。接受后立即加入原执行。
- **增加巨型 ComposerService 或持久化视图模型。** 否决：dispatch、队列和 provider 已有所有者，只增加小型 Remote、投影和 steer 接缝。

## Consequences

headless wire 新增可选的 `turn/steer`；旧端点的 unknown-method 会映射为 unsupported，再降级排队。核心/provider 能力缺失以及可选设置服务缺席都不会阻止启动。`room/delivery-state` 新增可选编辑/加入字段，旧 journal 仍可读。client 构建前必须刷新生成的 Remote 类型。

本次没有重设计目标、计划、后台活动或统计。transport 接受插话不等于每个 provider 的模型已经消费它。队列预览不再隐藏收件人，也不再用独立计数胶囊遮住原文。

## Testing

- `pnpm --filter @khorsheed/dsh-local-agent test`：62 个文件、616 个测试。早先被强杀进程留下的全量生成锁阻塞后，使用 `GEN_TYPERT_ONLY` 的分包标准构建也已通过。
- Codex：标准构建，23 个文件 / 279 个测试。Claude Code：标准构建，23 个文件 / 297 个测试。DSH：标准构建，20 个文件 / 270 个测试。Headless：标准构建，9 个文件 / 61 个测试。
- `GEN_TYPERT_ONLY=@khorsheed/dsh-room pnpm --filter @khorsheed/dsh-room build`：生成 Remote 类型后通过。Room：64 个文件 / 763 个测试，覆盖原始 @ 预览、编辑/删除、重复点击、加入后的恢复、不支持降级、原生 `agent.steer`、混合目标和两种 busy-Enter 偏好。
- 真实 Room 预览组件在 Chromium 的 1280×900 与 390×844 下使用官方 ui-theme sprite 验收。编辑保留 `@codex`，删除移除面板，插话立即离队且无吸收阶段；最终 console 零错误。预览初次暴露了 sprite 缺失与深色回退色不可读，均已修复并重新检查。
- 完整组合的隔离宿主也通过了真实 Kimi 队列流程：两条消息折叠、编辑保留 `@Builder`、删除离队、插话按预期禁用。Codex 与 Claude 都到达了 live 端点，但在能够接受插话之前分别返回 `usage_limit_exceeded` 和 `Credit balance is too low`。

- 合并 main 的凭据生命周期提交 `42f3958f5` 后，`DSH_HARNESS="$HOME/code/deepseek-harness" pnpm gate` 的 17 个步骤全部通过：全仓 build/test、396 项脚本测试以及 45 个包的 tarball 校验。Claude 的 fresh 与 resume 调用都保留凭据 scope 和 execution id。未宣称仅冷安装或 CI 能覆盖的验证。

## Deferred

Codex 与 Claude 因端点额度/余额限制未能完成模型轮次，因此真实接受的插话及模型消费仍未验证。Kimi 按设计只排队。原生 DSH 未使用 live 模型验证插话。生产 3080 验收单独记录，不由上述源码级检查替代。
