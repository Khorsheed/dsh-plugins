# 变更记录

## 0.1.18（2026-11-14）

- 统一卡片 CSP 处理，补充挂载加载状态、超时错误与重试，避免空白卡片。
- 完成宿主 rc.2 / rc.3 的官方 Markdown fence 插槽兼容验证。

## 0.1.19（2026-12-28）

- **分离轻量卡片与 3D 产物**：`inline-html-card` 只处理轻量 UI；`3d-artifact` 默认生成 HTML 文件并走文件预览，不再把 HTML、GLB 或 Base64 贴进回复。
- **修正 3D 作者引导**：真实结构与比例优先于体积，程序化几何仅用于明确标注的示意；统一 jsDelivr 与 Tier1 CSP，明确模块加载不等于零网络，避免默认引入外部解码器和不实启动耗时承诺。
- **修复片段卡片的 CSP 警告**：作者自带的 CSP meta 统一移入 srcdoc 的 `<head>`，不再因留在 `<body>` 而被浏览器忽略；未声明 CSP 时才注入默认策略。
- **增加挂载加载态与重试**：React 重建卡片时显示加载状态，srcdoc 显式上报就绪后才展示内容，避免初始空文档造成空白；停滞 10 秒后显示错误与重试，并完整清理旧容器、计时器和监听器。

## 0.1.17（2026-10-26）

- **README 重写**：改为面向用户的简短说明。无功能变更。

## 0.1.16（2026-10-22）

- **技能卡来源归一为包全名**：随包注册的两个作者 skill（`inline-html-card`、`3d-artifact`）的 `provider` 从裸词 `inline-html-render` 改为 `@khorsheed/dsh-inline-html-render`——能力目录的技能卡与其他插件一样显示包全名；行为与 skill 内容不变
- 适配宿主 0.2.1 线：退役 invariant 伴生并声明 `engines.dsh`（`>=0.1.2-rc.1 <0.3.0-0`）；peer 区间加 `|| ^0.2.1-rc.1`（严格解析路径下 `^0.2.0-rc.1` 不覆盖 0.2.1）；verifiedHost 前移 0.2.1-rc.1

## 0.1.15（2026-09-30）

无功能变更。加宽 `@deepseek-ai/dsh-*` peer 区间以覆盖宿主 0.2.0（0.2.0 的兼容闸会禁用 peer 区间不覆盖宿主版本的已装插件）。

## 0.1.14（2026-09-27）

- **修复 rc.1 宿主上卡片不再渲染**:rc.1 的 `CodeToolbar` 对 shiki 不认得的 fence 语言一律显示宿主本地化的通用标签(「代码块」),`dsh-card` 信息串完全不进 DOM(无 `.infostring`、无前导文本、无 `language-*` 类)。检测新增内容签名兜底:完整 HTML 文档(doctype/`<html` 开头 + `</html>` 收尾)或含逐字严格 CSP meta 的块即判定为卡片;`.infostring` 与前导文本两臂原样保留(旧宿主与 0.1.5 线不变)。裸 HTML 片段在信息串不可见的宿主上不再识别为卡片(已知损失,上游 `data-lang` 提案见 docs/upstream-proposals)。
- 从 `@khorsheed/dsh-file-preview` 接管 `3d-artifact` 作者 skill;两个 bundled skill 现在都通过既有的延迟 skills 注入注册,provider 统一为 `inline-html-render`。
- README 兼容段的 DOM 锚点复核钉到 master 0.1.7-rc.2(锚点无变化,无行为变更)。
