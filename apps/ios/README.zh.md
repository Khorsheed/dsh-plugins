# DSH Mobile for iOS

[English](README.md) | 中文

SwiftUI 连接页加 WKWebView，支持 iOS 17+。[mobile 插件](../../packages/mobile/README.md)负责移动 Web 展示；本工程不包含 Host 运行时、模型密钥或 npm 安装器。

## 构建

在 Xcode 打开 `DSHMobile.xcodeproj`，选择 DSHMobile scheme 与 iPhone 模拟器。仓库根目录命令：

```sh
xcodebuild -project apps/ios/DSHMobile.xcodeproj -scheme DSHMobile -configuration Debug -sdk iphonesimulator -derivedDataPath apps/ios/.build CODE_SIGNING_ALLOWED=NO build
mkdir -p apps/ios/.build
xcrun swiftc apps/ios/DSHMobile/HostAddress.swift apps/ios/Tests/main.swift -o apps/ios/.build/host-address-tests
apps/ios/.build/host-address-tests
```

实体手机需要配置自己的 Apple 开发团队与签名。Release 仅接受 HTTPS；Debug 允许 localhost HTTP 供模拟器测试。`DSH_MOBILE_TEST_URL` 是仅 Debug 使用的隔离测试主机启动环境变量，不提交带认证 URL 或启动设置。模拟器能访问 Mac loopback；实体手机不能用 Mac 的 `127.0.0.1` 地址。

## 真机开发

在 Xcode 选择自己的开发团队，或为真机构建传入 `DEVELOPMENT_TEAM=YOUR_TEAM_ID`。个人团队/设备标识不写入工程。签名开发产物放在忽略的 `apps/ios/.build-device`；通过 `xcrun devicectl device install app --device DEVICE_ID PATH_TO_APP` 安装。

若 iOS 提示免费开发签名 App 名额已满，需要设备所有者决定移除哪个已有测试 App，并先保留数据；不能自动卸载无关 App。安装成功但拒绝启动时，先检查签名描述文件及设备是否包含，再检查 iPhone「设置 → 通用 → VPN 与设备管理」里的开发者信任。当前测试描述文件在签发七天后到期；这属于开发安装，不是发行包。

Debug 连接设置展示 mobile 插件的布局状态及不含内容的 DOM 锚点数量，用于定位插件已加载却仍显示桌面布局的问题。诊断不包含登录 token 或会话正文；Release 不展示这些诊断。

## App 图标

内置 `DSHMobile/Assets.xcassets/AppIcon.appiconset` 在 Debug 和 Release 中提供不透明的 1024px 蓝白 D／对话气泡图标。Xcode 生成设备所需尺寸，iOS 应用外部圆角。这是静态玻璃风格图片，不依赖网络，也不跟随 Host 主题改变。成品 PNG 作为 App 构建输入明确纳入版本管理。

## 连接

输入可达的 HTTPS 根地址，或扫描官方登录二维码。宿主负责浏览器认证、配对和退出。WebKit 管理 Cookie，UserDefaults 只保存干净的主机地址。

连接页可切换主机、断开连接、清除本 App Cookie/缓存。清除不删除 Host 会话或撤销其他设备。用户点击的外部链接在配置的 WebView 之外打开。原生消息处理器校验主框架、同 origin 与桥接版本，处理 `ready`、`unloaded`、导航实际挂载的 `chrome` 状态，以及按能力声明开放的 `settings`/`scan` 请求。只有移动导航挂载后才隐藏回退连接栏，导航卸载时恢复。回前台通知 mobile 插件调用官方重连，不重复写命令。

蜂窝访问需要另行部署 HTTPS/WSS 转发并保留上游 Host/Origin 校验。Mac 必须保持唤醒和联网。本工程不代办网络配置、入口 Cookie Secure 加固、设备签名或蜂窝验收。

iOS 17.5 及以上支持 Apple Pencil 第二代或 Pro 的笔身双击：仅当当前页面同源，且系统动作是切换橡皮或切换到上一个工具时，才通过 `UIPencilInteraction` 转发。当前手写编辑器在最近非橡皮工具与橡皮之间切换。其他系统动作、旧系统、旧 App 和桌面浏览器继续使用工具栏。原生模拟器构建和 Web 事件测试已通过，实体 Pencil 的事件投递与手势识别仍需真机验收。

## 扫码登录与原生设置

首次连接时，在 App 输入可访问的 HTTPS 根地址，点「申请配对」。在已登录设备的「设置 → 远程连接」或新版 App 的「连接设置 → 查看配对申请」核对配对码后批准。等待期间可以从连接设置返回配对码。连接超时可点「连接并申请配对」，已有登录仍有效时直接进入应用。配对和扫码都需要先连上主机。

在电脑的「设置 → 远程连接」生成一次性二维码。先在宿主配置手机可达的 HTTPS 根地址和可信主机名。使用新版 App 扫码，旧版无法识别带片段的邀请。也可直接打开根地址申请配对，在电脑核对配对码并批准。

首次连接时或在登录页，点「扫码登录」。连接失败时可以核对主机，按提示重试、重新扫码或更换地址。使用一次性邀请后，点「检查登录状态」只会打开主机根地址。

VisionKit 在用户确认前只预览主机。扫码需要相机权限，关闭扫描页或进入后台会停止扫描。登录凭据仅留在内存。主机根地址返回的同源 401 HTML 登录页会正常显示，其他 401 继续提示认证失败。真机扫码仍需验证。

宿主重启或网络短暂中断时，前台的连接页会按 2、4、8、15、30 秒的间隔重试，之后每 30 秒一次。页面开始渲染后将持续加载，超过 30 秒会显示加载提示和手动重新载入按钮。点「重新连接」可立即用保留的登录状态打开主机首页。登录被拒或证书验证失败时停止自动重连。一次性邀请不会自动重放，普通令牌链接只在首次页面提交前遇到临时网络错误时重试一次。

## 当前限制

已验证模拟器构建/安装/启动，以及 iPhone Air（iOS 26.5.2）上的签名安装/启动；也已通过设备开发服务验证真机导航和只读截图；完整触控自动化仍未验证。真机键盘/安全区、附件、后台/切网恢复、文件导出/分享与社区插件组合仍待验收。没有 APNs 或后台长连接保证。Xcode 工程已配置 App 图标，但未配置发行签名，是开发构建，尚不能直接作为 App Store 成品。

[真机记录](../../docs/acceptance/mobile-device-2026-09-11.md)与[初始验收记录](../../docs/acceptance/mobile-rc1-2026-09-11.md)区分浏览器证据、原生构建证据与未验证流程。

原生设置 Form 增加布局选择（自动/移动/桌面），通过 `dsh-mobile-display` 发送已知模式；浏览器插件负责持久化，并通过既有带版本 ready 桥回报模式。SwiftUI 负责原生安全区，插件在本壳内移除重复底部 inset。Debug 渲染诊断包含输入区、frame、上下文行的数值边界，用于真机布局检查。

语音输入（图书馆答题卡等 Web 界面）在 WKWebView 内通过 `getUserMedia` 录音：工程声明了 `NSMicrophoneUsageDescription` ，首次录音会弹出系统麦克风授权。若缺少该权限声明，iOS 会在首次调用采集时直接终止 App。
