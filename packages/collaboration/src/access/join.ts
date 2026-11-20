import type { IncomingMessage, ServerResponse } from 'node:http'
import { applicationPath } from '../member-link.ts'
import { accountId, MemberError, type TargetMembers, type WorkspaceInvite } from './members.ts'
import type { AdmissionProvider, VerifiedAccount } from './host.ts'

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function invitationPage(invite: WorkspaceInvite, host: string, content: string) {
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>协作邀请</title><style>
  :root{color-scheme:light dark;font:16px/1.65 system-ui}body{margin:0}main{max-width:34rem;margin:12vh auto;padding:1.6rem}h1{font-size:clamp(1.6rem,5vw,2.2rem);line-height:1.25;margin:.4rem 0 1.2rem}p{overflow-wrap:anywhere}code{overflow-wrap:anywhere}button,.action{font:inherit;display:inline-block;background:#315cca;color:white;border:0;border-radius:.55rem;padding:.55rem 1.15rem;text-decoration:none;cursor:pointer}</style>
  <main><p>${escape(host)} · ${invite.kind === 'workspace' ? '工作区邀请' : '会话邀请'}</p><h1>${escape(invite.title)}</h1>${content}</main></html>`
}
export async function handleJoin(req: IncomingMessage, res: ServerResponse, host: { id: string; name: string },
  store: TargetMembers, provider: AdmissionProvider | undefined, authenticate: () => Promise<VerifiedAccount | undefined>) {
  const fail = (status: number, message: string) => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(message) }
  res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'same-origin')
  res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'")
  try {
    const match = applicationPath.exec(req.url ?? '')
    if (!match || !provider || match[1] !== host.id) return fail(404, '邀请不存在。')
    const state = store.snapshot(), invite = state.invites?.find(i => i.id === match[2])
    if (invite?.singleUse) return fail(404, '邀请不存在。')
    if (invite?.revoked) return fail(410, '这次分享的访问权限已撤销。你可以在自己的宿主移除这个入口。')
    if (!state.enabled || !invite || (invite.expiresAt !== null && invite.expiresAt <= Date.now()) || !invite.memberId && invite.claimUntil <= Date.now()) return fail(410, '邀请已失效。')
    const direct = provider.browserLogin && req.headers.host === new URL(provider.publicOrigin).host
    const form = direct && req.headers['content-type'] === 'application/x-www-form-urlencoded' && req.headers.origin === provider.publicOrigin
    if (req.method === 'POST' && (!form && req.headers['content-type'] !== 'application/json' || req.headers.origin && req.headers.origin !== provider.publicOrigin)) return fail(403, '申请来源无效。')
    const account = await authenticate()
    const key = account && accountId(account)
    const member = state.members.find(m => m.id === invite.memberId && accountId(m.account) === key)
    const pending = invite.applicants.some(a => accountId(a) === key)
    const reply = (memberId: string | null) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ hostId: host.id, memberId, status: memberId ? 'approved' : 'pending' }))
    if (req.method === 'GET' && req.headers.accept === 'application/json') {
      if (!account || !member && !pending) return fail(account ? 403 : 401, '此账号还未加入。')
      reply(member?.id ?? null); return
    }
    if (req.method === 'GET') {
      let content: string
      if (!direct) content = '<p>在自己的 DSH 入口打开「开发机连接 → 接受协作邀请」，粘贴此链接。</p><code>' + escape(new URL(req.url!, provider.publicOrigin).href) + '</code>'
      else if (!account) content = '<a class="action" href="/collaboration/login?invite=' + encodeURIComponent(req.url!) + '">登录并查看邀请</a>'
      else {
        const identity = '<p>当前账号 · ' + escape(account.displayName ?? account.subjectId) + ' · <a href="/collaboration/login?switch=1&amp;invite=' + encodeURIComponent(req.url!) + '">切换账号</a></p>'
        if (member && invite.kind === 'session') {
          res.writeHead(303, { location: '/collaboration/host/#shared-session=' + encodeURIComponent(invite.resource) }).end(); return
        }
        if (member) content = identity + '<p>已加入。</p><a class="action" href="/collaboration/host/">打开协作空间</a>'
        else if (invite.memberId || invite.recipient && accountId(invite.recipient) !== key) content = identity + '<p>当前账号无法接受此邀请。</p>'
        else if (pending) content = identity + '<p>申请已提交，等待宿主确认。</p><a href="">刷新状态</a>'
        else content = identity + '<form method="post"><button>' + (invite.recipient ? '接受邀请' : '申请加入') + '</button></form>'
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(invitationPage(invite, host.name, content)); return
    }
    if (req.method !== 'POST' || !account) return fail(account ? 405 : 401, '请先登录协作账号。')
    const saved = await store.requestInvite(invite.id, account)
    if (form) { res.writeHead(303, { location: req.url! }).end(); return }
    reply(saved.invites!.find(i => i.id === invite.id)!.memberId)
  } catch (error) { fail(error instanceof MemberError && error.code === 'storage-busy' ? 409 : 403, error instanceof MemberError ? error.message : '申请未完成。') }
}
