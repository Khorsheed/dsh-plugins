# Mobile 官方设备生命周期验收 — 2026-12-13

验收人：Kimi（自动操作）· 插件分支：`feat/host-030-alpha1-waves` · 宿主：`0.3.0-alpha.1`（`741a7ae1a55f`）

## 环境与边界

- 最终验收实例：`http://dsh-mobile.lvh.me:57243`。域名解析到本机 loopback，不是公网隧道；使用隔离 DSH_HOME、隔离工作区与可回放初始化消息，不连接真实模型或生产 3080。验收令牌不写入本文件。
- 使用桌面 Chrome 和独立的 iPhone viewport / Safari User-Agent 浏览器上下文。覆盖浏览器行为，不代替物理 iPhone、iOS 薄壳或真实 cloudflared 公网验收。

## 逐项结果

| 项 | 判据 | 结果 | 证据 |
|---|---|---|---|
| 单一连接入口 | 官方远程连接存在时不再出现旧“连接手机” | 通过 | 设置 → 远程连接只有官方访问地址、二维码、配对申请、设备管理和 Mobile 的“远程隧道”扩展；旧标题计数为 0 |
| 一次性二维码 | 使用 `/api/remoteConnection/create` 返回的一次性 URL，而不是启动登录 URL | 通过 | 新手机上下文打开 `?login=qr#…` 后自动进入应用；设备列表出现 iOS Safari；该路径不需要另一次批准 |
| 匿名配对与批准 | 未登录手机明确申请配对，桌面核对同一代码并批准 | 通过 | 新上下文根地址返回 401，显示“配对此设备”；`POST /pairing/request` 后两端显示同一代码；`decidePairing` 返回 200，手机自动登录，设备列表出现新 iOS Safari |
| 逐设备撤销 | 只退出配对手机，保留桌面和其他浏览器 | 通过 | 目标 iOS Safari 经确认后从设备列表移除；桌面仍为“在线 / 当前设备”，其他既有浏览器记录未受影响 |
| 官方握手能力 | 两个官方 Host 服务存在才声明设备配对 | 通过 | `/api/mobile/handshake` 返回 `devicePairing: true` 与 `official-device-hub`；直接探测 `remoteConnection` / `deviceHub`，不把浏览器 `remote.*` 代理当成宿主服务 |
| 旧宿主回退 | 官方能力缺席时旧登录路由与页面可用；新宿主不挂旧路由 | 通过 | 官方 Connection 组合的宿主测试覆盖路由挂载、卸载、两种能力状态及独立加载；旧连接组件测试保留 |
| 隧道 | 原 Quick Tunnel 控制移入官方远程连接扩展区 | 通过 | 隧道状态读取、启停、错误重试、轮询清理均有组件测试；未启动真实公网隧道 |
| 构建与测试 | Mobile 构建、全部包测试与发布打包检查 | 通过 | 41 个测试文件；250 项通过，3 项既有条件跳过；`pack-all-dist --only mobile` 通过 |

## 验收后修正

- 第一次浏览器验收发现握手误用浏览器专用 `remote.remoteConnection` / `remote.deviceHub`，导致实际已有官方能力却报告 `devicePairing: false`。已改为直接 Host 服务探测，增加单元及官方 Connection 组合回归测试，并在最终实例复验为 `true`。
- README 初稿把一次性二维码直登与匿名配对批准混为同一路径，已按实际官方行为分别描述。

## 尚未验收 / 退役边界

- 尚未验证物理 iPhone、Xcode 薄壳、真实 cloudflared 公网访问与睡眠恢复；这些不声称通过。
- 旧二维码生成器、Connect phone 组件和 `/api/mobile/connect` 只作为旧宿主回退保留，并非永久同时启用新旧页面。用户确认只支持含官方远程连接的基线后，可单独删除这些回退及其测试与 `qrcode-generator` 依赖。
- 未部署 3080、发布 npm 或升级仓库基线。
