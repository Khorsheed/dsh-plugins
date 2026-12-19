# @khorsheed/dsh-mobile

[English](README.en.md) | 中文

在 iPhone、iPad 和其他触屏设备上继续 DSH 会话。手机上可以按工作区或时间查找对话、滑动返回、切换面板，平板上可以并排看会话列表和聊天。输入时界面会跟着软键盘调整。

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/mobile-library.png" width="260" alt="按工作区分组的会话与搜索">
<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/mobile-conversation.png" width="260" alt="手机聊天与输入工具">

## 安装

在「插件 → 添加插件」输入 `@khorsheed/dsh-mobile`。已安装「基础体验」的用户已包含移动端。

## 在手机上打开

1. 用手机浏览器打开你能访问的 DSH 地址，申请配对，在电脑上核对配对码并批准。也可以在电脑浏览器的「设置 → 远程连接」生成一次性二维码，用手机扫码。
2. 如果没有生成二维码的按钮，请先让部署者设置手机可达的地址。电脑自己的 `127.0.0.1` 只能在本机使用。移动端不会开通公网访问。
3. 可以把页面添加到主屏幕。布局偏好只保存在当前设备上。

已登录设备可以在移动端设置点「查看配对申请」。宿主支持此功能且当前设备有审批权限时，才会显示入口。请核对两端配对码后再批准。

从旧版本升级前，请先在旧版「远程连接」停用临时公网入口，并确认有其他地址可用。详见[连接与升级说明](docs/reference.md)。

## Compatibility

需要 DSH 0.3.0-alpha.1 或更新的兼容版本。由宿主提供登录与设备管理。手机浏览文件夹需要宿主支持应用内目录浏览。iOS 壳可选，真机验收仍在进行。
