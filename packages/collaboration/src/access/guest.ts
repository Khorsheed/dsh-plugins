import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { oncePath, membershipPath, guestLink } from '../member-link.ts'
import { accountId, MemberError, type TargetMembers } from './members.ts'

/** A private local key makes a retried redemption recoverable after a lost response. */
async function localKey(root: string) {
  const file = join(root, 'guest-key')
  const readKey = async () => {
    const key = await readFile(file)
    if (key.length !== 32) throw Error('本机成员凭证存储损坏。')
    return key
  }
  try { return await readKey() } catch (e: any) { if (e.code !== 'ENOENT') throw e }
  await mkdir(root, { recursive: true, mode: 0o700 })
  const temp = file + '.' + randomUUID()
  await writeFile(temp, randomBytes(32), { mode: 0o600, flag: 'wx' })
  try { await link(temp, file) } catch (e: any) { if (e.code !== 'EEXIST') throw e } finally { await unlink(temp) }
  return readKey()
}
export async function taskLinkKey(root: string, id: string, origin: string) {
  return createHmac('sha256', await localKey(root)).update(JSON.stringify(['machine-task-v1', id, origin])).digest('base64url')
}
export async function guestHeaders(root: string, url: URL) {
  const parts = (oncePath.exec(url.pathname) ?? membershipPath.exec(url.pathname))!
  const secret = createHmac('sha256', await localKey(root)).update(JSON.stringify([url.origin, parts[1], parts[2]])).digest('base64url')
  return { authorization: 'DSH-Guest ' + parts[2] + '.' + secret }
}
function presenter(req: IncomingMessage) {
  const match = /^DSH-Guest ([\w-]{1,100})\.([\w-]{43})$/.exec(req.headers.authorization ?? '')
  if (match) return { id: match[1]!, account: { providerId: 'dsh-guest', tenantId: match[1]!, subjectId: createHash('sha256').update(match[2]!).digest('base64url') } }
}
export function guestAccount(req: IncomingMessage, store: TargetMembers) {
  const p = presenter(req)
  if (!p) return
  const state = store.snapshot(), invite = state.invites?.find(i => i.singleUse && i.id === p.id && !i.revoked)
  const member = invite && state.members.find(m => m.id === invite.memberId && accountId(m.account) === accountId(p.account))
  if (member && store.effectiveMember(member.id)) return { ...p.account, displayName: member.name }
}
export async function guestRoute(req: IncomingMessage, res: ServerResponse, hostId: string, store: TargetMembers) {
  res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer')
  const match = oncePath.exec(req.url ?? ''), route = match ?? membershipPath.exec(req.url ?? '')
  const state = store.snapshot()
  const invite = state.invites?.find(i => i.singleUse && i.id === route?.[2])
  if (route?.[1] !== hostId || !invite) { res.writeHead(404).end('邀请不存在。'); return }
  const expired = invite.expiresAt !== null && invite.expiresAt <= Date.now()
  if (invite.revoked || match && (!state.enabled || expired)) { res.writeHead(410).end('此邀请已关闭。'); return }
  if (req.method === 'GET' && match) {
    const closed = invite.memberId !== null || invite.claimUntil <= Date.now()
    res.writeHead(closed ? 410 : 200, { 'content-type': 'text/plain; charset=utf-8' })
      .end(closed ? '此邀请已关闭。' : '在自己的 DSH「插件 → 开发机连接 → 接受协作邀请」中粘贴链接，填写名字加入。')
    return
  }
  const p = presenter(req)
  if (req.method !== 'POST' || p?.id !== invite.id || req.headers.origin) { res.writeHead(403).end(); return }
  try {
    if (match) {
      const displayName = decodeURIComponent(String(req.headers['x-dsh-guest-name'] ?? ''))
      if (!displayName.trim()) throw new MemberError('invalid-name', '请填写你在会话中显示的名字。')
      await store.claimGuest(invite.id, { ...p.account, displayName })
    } else await store.leaveGuest(invite.id, p.account)
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ title: invite.title, kind: invite.kind, resource: invite.resource }))
  } catch (e) { res.writeHead(e instanceof MemberError && e.code === 'storage-busy' ? 409 : 403, { 'content-type': 'text/plain; charset=utf-8' }).end(e instanceof MemberError ? e.message : '邀请操作失败。') }
}
export async function redeemGuest(root: string, address: string, name: string, signal: AbortSignal) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) throw new MemberError('invalid-name', '请填写 1 至 80 个字符的显示名称。')
  const url = guestLink(address)
  const response = await fetch(url, { method: 'POST', signal, redirect: 'error', headers: { ...await guestHeaders(root, url), 'x-dsh-guest-name': encodeURIComponent(name) } })
  if (!response.ok) throw new MemberError('invite-unavailable', '邀请已使用、已过期或已关闭。')
  const info = await response.json()
  if (typeof info.title !== 'string' || !info.title.trim()) throw Error('invalid-invitation')
  url.pathname = url.pathname.replace('/once/', '/membership/')
  return { name: info.title.trim().slice(0, 80), address: url.href }
}
