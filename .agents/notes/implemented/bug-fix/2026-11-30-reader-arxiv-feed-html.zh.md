# Agent Note：arXiv RSS 条目抓取带版本的 HTML 全文

Status: implemented

## 问题

[单篇链接接入决策](../../implemented/feature/2026-09-20-reader-link-ingest.md) 会把粘贴的 `/abs/` 和 `/pdf/` 链接升级为 arXiv 的 LaTeXML HTML，但对应的 feed 路径当时被刻意推迟。因此，即使完整 HTML 论文存在，RSS 条目仍只抓 `/abs/` 并显示摘要。RSS 的 `<link>` 不带版本，而 `<guid>` 带有准确版本（`oai:arXiv.org:2611.35423v1`）。如果只保存升级后的 URL，下一次 `getEntryBody` 仍按 RSS URL 查询就会失配；如果只保存 RSS URL，相对资源的解析基准又会出错，也无法安全地把旧摘要只升级一次。

## 决定

- **沿用单篇链接策略，同时保留 feed 版本。** `fetchEntryBody` 把稳定条目 id 中的 guid 传给 `arxivHtmlUrl`。OAI guid 或 arXiv URL guid 只有在去掉版本号后仍与条目链接指向同一篇论文时才提供版本；畸形或其他论文的 guid 不能改变抓取目标。先抓带版本的 `/html/`；只有裸 404 才通过 `arxivAbsUrl` 回退到同一版本摘要页。输入本身已经是 `/html/` 时直接抓取，即使 404 也绝不降级成摘要。其他拒绝和传输错误仍如实报告，绝不改抓另一页把它们藏起来。
- **缓存身份与文档身份分开。** `entryUrl` 是 `getEntryBody` 使用的 RSS／保存链接 URL；`url` 仍是实际抓取、用于正文提取和相对资源的文档 URL。两者同时经过 `fetchEntryBody`、持久化 raw 记录和 `getRawBody`。`ReaderEntryBody` 用 `url` 保存条目 URL，用 `fetchedUrl` 保存实际文档。直接抓取、raw sweep 和渲染抓取的存储路径都保留这对地址。
- **缓存版本独立于来源 URL。** 宿主给所有新正文写入 `cacheVersion: 2`，包括没有实际 `fetchedUrl` 可言的 feed 自带正文。arXiv `/abs/` 缓存若没有这个字段，读取时就标为过期，让旧摘要走正常的打开／自动补抓路径；在成功写入当前版本正文前会保持过期（既有失败退避仍然生效）。HTML、ABS 回退和 feed 自带正文都带当前缓存版本并保持新鲜；`fetchedUrl` 只记录文档事实，不兼任迁移标记。
- **明确接受传输成本。** 早先推迟是为了避免自动补抓下载几百 KB 的 HTML；现在用户明确要求 RSS 条目也要全文。现有条目上限、双 worker 补抓和正文大小上限继续作为约束，不再用只给摘要来暗中节省流量。

## 考虑过的其他方案

**总是使用无版本 `/html/<id>`。** 否决：对 `2611.35423`，无版本与 `v1` 当前响应相同，但明天无版本地址可能指向更新的版本。feed guid 才是出版方对版本的声明；其他论文的 guid 会被忽略。

**全程只保留一个 URL。** 否决：只存 HTML URL 会让后续缓存查找全部失配；只存条目 URL 会让相对图片按错误文档解析。

**每次读取都让所有 arXiv `/abs/` 正文过期，或从 `fetchedUrl` 推断缓存版本。** 否决：没有 HTML 版本的论文会永远重复抓取，feed 自带正文也没有可供推断的文档抓取 URL。宿主统一持有的 `cacheVersion` 覆盖所有存储路径；旧条目只在新正文成功写入前保持过期，并非失败后也永不再试。

## 影响

- 有 HTML 版本的 RSS 条目显示论文全文，不再只有摘要；没有 HTML 版本的条目保留已修正的摘要提取和原有 PDF 限制。
- 再打开已升级条目时直接读缓存全文，不再重复抓取，包括超过 256 KiB 的 file-backed 正文；抓取后尚未提取就离开页面的 raw payload 保留同一对 URL，缺少 `entryUrl` 的旧 raw 记录则回退到条目链接。
- HTML 下载明显大于摘要页（实测 `2611.35423v1`：原始 243,796 字符、提取后 120,326 字符，而摘要为 1,782 字符）。现在这是通过 feed 读完整论文时有意承担的成本。

## 测试

- 纯 guid／版本匹配，包括其他论文和畸形 guid 的拒绝。
- 宿主抓取：优先带版本 HTML、同版本 404 回退、已有 `/html/` 即使 404 也直接抓取不降级、403 不回退、raw payload 保留 URL，以及随后按 RSS URL 命中内联和 file-backed 缓存。
- 浏览器 raw sweep：条目 URL 与实际文档 URL 都到达 `storeEntryBody`；旧 raw 记录回退条目链接，既有渲染抓取测试保持全绿。
- 状态归一化：连续读取时旧 `/abs/` 在替换前保持过期，`/html/`、新的 `/abs/` 回退和 feed 自带正文保留原过期时间与当前 `cacheVersion`。
- 对 `2611.35423v1` 的真实网络端到端：抓到 HTML、提取 Introduction，再用无版本 RSS `/abs/` 身份连续读到同一份全文。
