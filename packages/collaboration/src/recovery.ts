/** Presentation only: upstream authorization decisions are never converted to grants. */
export function connectionFailure(status: number, participant: boolean) {
  if (status === 401) return { title: '登录已失效', detail: participant ? '请返回自己的入口重新验证账号，再打开此开发机。' : '请返回入口，重新授权这台开发机。', retry: false }
  if (status === 403) return { title: '当前账号没有访问权限', detail: '请联系开发机管理员确认授权。重新连接不会增加权限。', retry: false }
  if (status === 410) return { title: participant ? '邀请已结束' : '连接已不可用', detail: participant ? '邀请可能已过期或被停止，请向管理员获取新的邀请。' : '请返回入口检查开发机地址与连接配置。', retry: false }
  return { title: '开发机暂时无法连接', detail: '网络或开发机服务可能暂时不可用。可以重试连接，或返回自己的入口。', retry: true }
}

export function connectionFailureStatus(code: unknown): number {
  if (code === 'sign-in-required' || code === 'participant-sign-in-required') return 401
  if (code === 'participant-path-denied' || code === 'participant-unverified') return 403
  if (code === 'not-found') return 410
  return 502
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
/** The return target is an authenticated entry origin; no upstream error or credential is rendered. */
export function recoveryPage(status: number, participant: boolean, entryOrigin: string): string {
  const entry = new URL(entryOrigin)
  if (entry.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(entry.hostname) || entry.username || entry.password || entry.search || entry.hash || entry.pathname !== '/') throw Error('Invalid entry origin')
  const failure = connectionFailure(status, participant)
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escape(failure.title)}</title>
<style>:root{color-scheme:light dark}body{margin:0;background:Canvas;color:CanvasText;font:16px/1.7 system-ui}main{max-width:540px;margin:12vh auto;padding:24px}h1{font-size:24px}p{opacity:.8}nav{display:flex;flex-wrap:wrap;gap:16px}a,button{font:inherit;color:LinkText;padding:8px 12px;border:1px solid GrayText;border-radius:8px;background:transparent}</style></head>
<body><main><h1>${escape(failure.title)}</h1><p>${escape(failure.detail)}</p><nav>${failure.retry ? '<button id="retry" type="button">重试连接</button>' : ''}<a id="return-entry" href="${escape(entry.origin + '/collaboration/return/')}">返回我的入口</a></nav></main>
<script>history.replaceState(null,'','/collaboration/view/'+location.hash);document.getElementById('retry')?.addEventListener('click',()=>location.reload())</script></body></html>`
}
