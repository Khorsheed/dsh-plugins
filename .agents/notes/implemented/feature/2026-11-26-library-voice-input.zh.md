# Agent Note: 图书馆语音输入与共享语音内核

Status: implemented

[English](2026-11-26-library-voice-input.md) | 中文

## Problem

在手机上为图书馆章节考的长问答题打字很吃力。宿主虽然提供实验性语音输入组合，但其麦克风界面绑定会话输入区（`conversation.input.activity`），识别结果只能进入会话草稿，插件面板无法复用。其他插件也有自己的文字输入面（canvas 卡片、小说批注、eval 回送），如果图书馆各自实现一套录音，必然被复制并发散。

## Decision

- **复用宿主识别管线，而非其界面。** 唯一的宿主触点是实验性 `remote.speech` Remote（`catalog()` 提供就绪状态与输入上限，`transcribe()` 识别一段完整录音）。识别在 Host 机器上由用户已启用的引擎执行（官方 SenseVoice 或社区 transcribe 引擎），浏览器只负责采集音频。不写 Session 事件、不激活 Agent：识别结果就是草稿文字，提交权始终在用户。transcribe 引擎在注册时检查模型缓存：模型完好就意味着宿主每次重启后直接就绪，不必再手动准备（此前重启会把它重置为未准备并挡住录音）。
- **一个源码级包承载全部语音能力。** `@khorsheed/dsh-client-ui-voice-input`（私有、`source-plane-library`、无 cordis 行）包含：浏览器采集（`Recording` → 16 kHz 单声道 PCM16 WAV base64，镜像宿主 audio 模块但不 import 它）、无头 `VoiceInput` 状态机（`idle → recording → transcribing → idle/failed`，失败保留录音可重试，epoch 计数使迟到结果失效）、React 绑定（`useVoiceSnapshot`、`VoiceInputBar`、`IconMicrophone`），以及读取 `ctx.get('remote.speech')` 的 `probeSpeechRemote(ctx)`。wire 面以结构化类型声明——零宿主 import——上游 API 变化只需改 `speech.ts`。
- **Remote 由消费方注入。** 图书馆在客户端入口监听它（`watchSpeechRemote`：先做一次 `ctx.get` 探测，再用 `ctx.inject(['remote.speech'], …)` 覆盖晚挂载与撤离——Remote 命名空间服务在插件 apply 之后才异步安装，缓存一次性探测会让麦克风永远不出现），以 `LibraryPaneInjected.voice` 下传响应式句柄；题卡用 `useSyncExternalStore` 订阅，没有它时控制器报告 `available: false`，不渲染任何语音入口。这使内核不依赖宿主、可用 fake 做单测。
- **语音属于键盘模式。** `QuestionCard` 中识别文字插入 textarea 光标处，进入现有草稿（经 `onDraft`/`saveQuizDraft` 持久化），撤销条可恢复插入前草稿。录音达到 catalog 时长上限自动完成；切换模式、提交、作答完成或卸载都会取消并释放麦克风。识别失败保留录音，可重试或丢弃。录音前检查引擎就绪状态：选中引擎已就绪就用它，否则改用任一已就绪引擎（请求中显式指定），没有任何可用引擎才给出本地化未就绪提示——点击绝不触发模型下载。

## Alternatives considered

- **官方 composer 麦克风界面。** 否决：它绑死会话草稿，无法指向插件 textarea。
- **Web Speech API。** 否决：Safari 支持不一致、音频发往厂商服务器、桌面与移动体验分裂。
- **自挂载语音插件。** 否决：这是供其他界面消费的能力而非可挂载行，handwriting 源码级包是先例。
- **现在接 DeepSeek 云端 ASR。** 暂缓而非否决：`speechToText` 注册表已接受 `location: 'cloud'` 引擎，后续 `speech-deepseek` 包可直接插入，内核与图书馆都不用改。
- **把录音实现抄进图书馆。** 否决：采集生命周期（授权竞态、track 释放、中断）最易写错，第二个消费方必然 fork 出分叉。

## Consequences

- 移动端速度取决于上传（PCM 32 KB/秒、≤4 MB）加 Host CPU 推理（非自回归 int8 模型，一段答题通常几秒），手机上不做推理。真正的首启成本是 Host 上一次性的约 1 GB 引擎模型下载，通过未就绪提示呈现，不做隐式下载。
- 未来每个消费方只需加 `workspace:*` 依赖、探测 `remote.speech`、放置自己的按钮；录音条的文案全部由 prop 传入，语言归属不泄漏进内核。
- 图书馆兼容性说明新增语音降级条款（宿主 ≥0.2.2-rc.2 且已启用语音引擎，否则仅键盘/手写）。实验性 wire 面可能随宿主升级变化，验收须重新探测，`speech.ts` 是唯一适配点。
- 在 iOS 壳内，WKWebView 中调用 `getUserMedia` 需要 App 声明 `NSMicrophoneUsageDescription`（已加入 `apps/ios/DSHMobile.xcodeproj`）：缺少该键时 iOS 会在首次采集时直接终止 App。设备必须安装带该键的 App 构建，JS 侧无法防御这种崩溃。

## Testing

- `packages/client-ui-voice-input/tests`：WAV/base64 编码、九个控制器用例（不可用、正常路径、未就绪、权限、失败重试、丢弃、空识别、录音/识别中取消），以及 speech watch 用例（晚挂载、撤离、apply 时已挂载）。
- 图书馆集成由 workspace 构建及 3080 部署的真机验收覆盖（录音→插入→撤销、失败重试、无 speech Remote 降级）。
