# @khorsheed/dsh-personal-workbench

[English](README.en.md) | 中文

从「个人工作台」打开正在学的教材，接着做上次没交的试卷。

同时学几门课时，你可能记得书名，却想不起上次是在哪段对话里答题。打开工作台，搜项目或教材，点「继续答题」。原来的对话和图书馆会一起回来。

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench.png" width="640" alt="个人工作台的学习列表，大学物理可继续答题，高中物理可打开项目">

## 能做什么

- **找教材**。用项目名或书名搜索已绑定的学习项目。
- **回到原会话**。点「打开项目」，就能和之前的教练继续学习。
- **继续答题**。在同一个浏览器打开过试卷后，可直接回到原卷。文字和手写草稿仍由图书馆保管。
- **专注学习**。宽屏下选「专注」会全屏打开教材。选「自动」则沿用原来的布局。
- **回到对话**。没有要切换的项目时，点右上角的「回到对话」。

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench-phone.png" width="320" alt="手机宽度下的单列项目列表与搜索框">

## 安装

此版本尚未发布。发布后，在 DSH 的「插件 → 添加插件」里输入 `@khorsheed/dsh-personal-workbench`，点安装。

搭配支持工作台的图书馆，在学习对话里绑定项目或教材。桌面从左栏进入「个人工作台」，新版移动端可从会话列表顶部进入。

## 已知限制

- 首版支持学习。若没有可用的学习会话，请先在学习模式中打开图书馆并绑定教材。
- 换浏览器或设备后，仍可打开已绑定的教材。未提交的草稿和试卷快捷入口只保留在原浏览器。
- 绑定或试卷发生变化后，刷新项目列表即可重新选择。

## Compatibility

最低版本和已验证版本均为 DSH 0.3.0-rc.2。项目入口需要相应插件提供。

## 给开发者

[客户端入口](src/client/index.ts) · [隔离试用与验收](../../scripts/workbench-m0/README.md)
