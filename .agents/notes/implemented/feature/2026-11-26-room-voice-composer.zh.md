# Agent Note: room composer 语音模式

Status: implemented

[English](2026-11-26-room-voice-composer.md) | 中文

## Problem

Room 的 composer 是对 `conversation.composer` 的自绘接管（textarea + 发送 + 协调者 chip + 模型位）。手机上给协调者写长消息很吃力，而加高输入框不是答案：语音应是沉浸式手势，不是更多界面元素。宿主官方语音界面只面向会话草稿，room 需要自己的语音面，同时保留协调者与模型选择——它不是微信语音消息的翻版，因为接收方是读文字的 agent。

## Decision

- **键盘 composer 不动。** 既有 textarea、@ 菜单、chips、附件、协调者 chip、模型位与发送/停止行为完全不变。语音是可选模式，从底行麦克风按钮进入，仅在被监听的 `remote.speech` 存在时显示。
- **语音模式只有一行。** 键盘图标退出、同一个 `RoomModelPicker`、加宽的「按住 说话」按钮。协调者 chip 保持在卡片顶部，寻址与模型位不丢失。
- **沉浸式按住说话层。** 按下启动共享 `VoiceInput` 内核；全屏浮层显示大波形卡与两个普通按钮「取消 / 转文字」——手势评审后明确去掉滑动选择与松手执行：说完点其中一个按钮即可。配色全部使用设计令牌（bg-base 卡片、info-fill 波形与主按钮），不用交互稿的微信绿，两种主题下文字都可读。预览为聊天气泡（bg-base 底、细边、右下小尾巴，小号「取消 / 发送」按钮），不是弹窗卡片；带「发给 {协调者} · {模型}」提示——模型跟随实际回答者：内部协调者用主 agent 模型位，外部 CLI 协调者用成员 provider（绝不误用主 agent 模型位）——不做「存草稿」动作（用户可自行复制），不发原语音（agent 读文字）。语音行是一个 flex 单行（退出图标、模型位、按住按钮），不再竖向堆叠。
- **预览发送走 composer 的裸消息分发。** `submit(sessionId, text)`——与键盘发送相同的 postMessage 路径，发给当前协调者，不经过输入机的 submit，不带附件、任务标签或 @ 选择。失败时预览保持打开并内联显示错误。
- **一个内核，两层皮肤。** `RoomVoice` 只是手势与呈现：任一就绪引擎回退、120 秒上限、失败保留录音重试、卸载/退出取消、Remote 订阅监听，全部复用 `@khorsheed/dsh-client-ui-voice-input`，与图书馆答题一致。降级也一致：无 Remote 不显示麦克风；未就绪/权限/空识别/中断等错误就地本地化。

## Alternatives considered

- **加高或第二个 composer。** 否决：用户明确要求更少界面元素，且键盘体验不能变。
- **微信式发送原语音。** 否决：接收方是 agent，只有转写文字有意义。原语音未来可作为附件能力回归。
- **松手直接发送、无预览。** 否决：识别错误会直达 agent；预览气泡是唯一的审阅步骤，可就地编辑。
- **room 自实现录音器。** 否决：采集生命周期与 Remote 就绪判断正是共享内核已有的职责。

## Consequences

- 语音消息是发给协调者的裸消息：不带草稿附件、任务标签或 @ 选择，也不经过 `/compact` 处理。这是有意的范围裁剪。
- 浮层为视口固定定位（z-index 1000/1001），并从按住按钮捕获指针，手势可以滑出按钮继续。退出模式与卸载都会释放麦克风。浮层与预览通过 `createPortal` 渲染到 `document.body`：带 transform/filter 的祖先会把 `position: fixed` 困在 composer 卡片内，造成半屏错位。采集显式 `resume()` AudioContext（iOS 在异步就绪检查后创建时保持 suspended），计时在识别中保留最后读数而不是清零。
- 真实实现中协调者 chip 没有复制进语音行（它在卡片顶部）；交互稿里的行内 chip 是简化画法。
- 语音能力按宿主而非按 room 生效：组合里有 `remote.speech` 且有就绪引擎就出现麦克风，否则 composer 与之前完全一致。

## Testing

- `packages/room/tests/room-voice.client.spec.tsx`：按住 → 预览 → 编辑 → 按原文发送、左滑取消、未就绪降级、失败 → 重试 → 预览。
- 既有 composer 套件（65 个文件）覆盖未变的键盘路径；room 构建 + 测试与 `check:plugins` 为新增许可边 `room → client-ui-voice-input` 把关。
