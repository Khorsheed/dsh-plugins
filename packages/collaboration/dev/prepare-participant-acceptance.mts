import { readFile, writeFile } from 'node:fs/promises'
const root = new URL('./lib/', import.meta.url)
const entries = await Promise.all([4796, 4797].map(async port => JSON.parse(await readFile(new URL(`../lib/development-${port}/runtime.json`, import.meta.url), 'utf8'))))
const runtime = JSON.parse(await readFile(new URL('../../room/dev/multi-host-probe/lib/official-runtime.json', import.meta.url), 'utf8'))
const invitations = JSON.parse(await readFile(new URL('official-invitations.json', root), 'utf8'))
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
await writeFile(new URL('acceptance-content.html', root), `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>从自己的实例开始协作</title>
<style>:root{color-scheme:light dark}body{font:16px/1.8 system-ui;max-width:1000px;margin:40px auto;padding:0 24px}h1{font-size:28px}nav{display:flex;gap:18px;flex-wrap:wrap;padding:24px;border:1px solid #8885;border-radius:16px}a{color:light-dark(#3266dc,#9cbfff)}section{margin:24px 0;padding:20px;border:1px solid #8885;border-radius:16px}input{width:95%;padding:10px;margin:8px 0;font:14px monospace}button{padding:8px 14px;font:inherit;cursor:pointer}li{margin:8px 0}code{padding:2px 5px;background:#8882}</style>
<h1>从自己的实例开始协作</h1><p>两人各用自己的实例，在原生界面里切换本地与共享会话。账号使用本机测试身份；共享会话和 Kimi 执行是真实的。</p>
<nav><a data-entry="alice" target="_blank" rel="noreferrer" href="${escape(entries[0].url)}">打开 Alice 的实例</a><a data-entry="bob" target="_blank" rel="noreferrer" href="${escape(entries[1].url)}">打开 Bob 的实例</a><a data-entry="owner" target="_blank" rel="noreferrer" href="${escape(runtime.processes.cloud.url)}">打开共享开发机管理</a></nav>
<section><h2>先体验日常使用</h2><ol><li>打开 Alice、Bob 的实例。各自顶部选择「共同开发 · cloud Room」，仍在原标签页进入共享对话。</li><li>直接发送「不要改文件，请介绍当前游戏的颜色和计分规则。」默认由已配置的 Kimi Builder 回复，另一人也能看到。</li><li>点击「查看成员会话」可直接续聊同一个 Kimi。通过顶部切换器返回「Alice 的实例」或「Bob 的实例」。</li><li>在自己的实例新建普通会话、输入草稿，再切换去协作并返回，检查本地会话与草稿保留。</li></ol><p>本地实例未配置 DSH 模型密钥；本地这一步检查会话和草稿。共享对话使用开发机已有的 Kimi 凭据。</p></section>
<section><h2>从接受邀请开始验收</h2><p>当前两边已保存邀请。想从头体验时，可先在自己的「插件 → 开发机连接」移除协作连接（不会删除共享会话），再选择「接受协作邀请」，填写名称并粘贴对应链接。</p>
<label>Alice 的邀请<input id="alice-link" readonly value="${escape(invitations.links.alice)}"></label><button onclick="copy('alice-link',this)">复制 Alice 邀请</button><br>
<label>Bob 的邀请<input id="bob-link" readonly value="${escape(invitations.links.bob)}"></label><button onclick="copy('bob-link',this)">复制 Bob 邀请</button></section>
<section><h2>验收授权撤销</h2><ol><li>在共享开发机管理界面，展开「多人协作验收」工作区，打开 <code>cloud Room</code>，点击顶部「协作」。</li><li>停止 <code>fixture:local:alice</code> 的分享。Alice 再打开或刷新协作页应被拒绝，并能返回自己的实例；Bob 仍可继续对话。</li><li>重新邀请时填写 <code>fixture:local:alice</code>。把新生成的链接交给 Alice，在她自己的实例接受；旧链接不会恢复。</li></ol></section>
<section><h2>验收真人成员与消息署名</h2><ol><li>Alice、Bob 分别进入共享会话，确认自己的消息在右、对方消息在左，名称旁不加“你”。Agent 卡片保留原有样式。</li><li>打开「成员」，查看「协作者」中的宿主、Alice、Bob 与下方原有 Agent。列表表示授权，不表示在线。</li><li>宿主点击「邀请与权限」，邀请一个指定账号并停止其分享，确认成员名单同步更新。参与者可查看名单，不能管理邀请。</li><li>历史失败记录默认折叠，展开后仍能核对内部撤销测试。旧宿主发言没有个人身份记录，因此显示“宿主用户”。</li></ol></section>
<p>会话中标有 REVOKED_INPUT 的失败记录来自内部撤销测试，保留在折叠区域供核对；它们表示被撤销的消息按预期遭到拒绝，不影响当前获授权的对话。</p>
<p>本轮范围：自己的实例接入、原生会话、成员续聊、返回本地、撤销与重新邀请。公网 Relay 登录、跨目录成员分享和游戏项目面板授权仍未完成。已有 3080、4296／4297 与前一轮 4697／4698 保留。</p>
<script>async function copy(id,button){try{await navigator.clipboard.writeText(document.getElementById(id).value);button.textContent='已复制'}catch{document.getElementById(id).select();button.textContent='请复制选中的链接'}}</script></html>`, { mode: 0o600 })
console.log('Private complete-journey acceptance entry updated.')
