import type { IncomingMessage, ServerResponse } from 'node:http'
import { applicationPath } from '../member-link.ts'
import { accountId, MemberError, type TargetMembers, type WorkspaceInvite } from './members.ts'
import type { AdmissionProvider, VerifiedAccount } from './host.ts'

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function invitationPage(invite: WorkspaceInvite, host: string, content: string) {
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>协作邀请</title><style>
  :root{color-scheme:light dark;font:16px/1.65 system-ui}body{margin:0}main{max-width:34rem;margin:12vh auto;padding:1.6rem}h1{font-size:clamp(1.6rem,5vw,2.2rem);line-height:1.25;margin:.4rem 0 1.2rem}p{overflow-wrap:anywhere}code{overflow-wrap:anywhere}</style>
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
    if (!invite.memberId || req.method !== 'GET') return fail(410, '请联系分享方生成一次性邀请链接。')
    if (req.headers.accept === 'application/json') {
      const account = await authenticate()
      if (!account) return fail(401, '请登录已获授权的账号。')
      const member = store.effectiveMember(invite.memberId)
      if (!member || accountId(member.account) !== accountId(account)) return fail(403, '此账号无法打开该分享。')
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ hostId: host.id, memberId: member.id, status: 'approved' }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(invitationPage(invite, host.name, '<p>已加入的成员可以从自己的 DSH 侧栏打开分享。需要重新加入时，请联系分享方生成一次性邀请。</p>'))
  } catch (error) { fail(error instanceof MemberError && error.code === 'storage-busy' ? 409 : 403, error instanceof MemberError ? error.message : '申请未完成。') }
}
