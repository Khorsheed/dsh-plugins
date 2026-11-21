import { IconLinkOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { type PermissionGrant } from '../access/permissions.ts'
import type { MemberState } from '../access/members.ts'
import { MemberInvitations } from './member-invitations.tsx'
import css from './style.module.css'

interface Resource { id: string; name: string; previousShare?: boolean }
type SessionList = { byId: Record<string, { blank: boolean; origin?: string; title?: string }> }
const noSessions = () => undefined
const noSubscription = () => () => {}
interface ManagementContext {
  host?: Resource
  origin?: string
  workspaces: (Resource & { sessions?: Resource[] })[]
  owner: boolean
  canManage: boolean
  state: MemberState
}
const sections = [{ id: 'workspace', label: '工作区成员' }, { id: 'session', label: '会话分享' }] as const
type Section = typeof sections[number]['id']
function membership(grant: PermissionGrant, section: Section, id: string): string {
  if (section === 'workspace') return grant.memberWorkspaces.includes(id) ? '工作区成员' : ''
  return grant.sharedSessions.includes(id) ? '会话分享' : ''
}
function useManagement(ctx: any, view: 'panel' | 'machine', includeTitles = false, initialSessionId?: string, inviting = false) {
  const [context, setContext] = useState<ManagementContext>(), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const call = async (method: string, request?: unknown, signal?: AbortSignal) => {
    const answer = await ctx.get('connection').rpc.call('/api', 'collaborationMembers/' + method, { args: { request } }, signal)
    if (!answer.ok) throw Error(answer.error.message ?? '协作权限暂不可用。')
    return answer.value
  }
  const readContext = (signal?: AbortSignal) => call('context', { view, sessionId: initialSessionId, includeTitles }, signal)
  useEffect(() => {
    const controller = new AbortController()
    void readContext(controller.signal).then(value => { if (!controller.signal.aborted) setContext(value) }, cause => { if (!controller.signal.aborted) setError(cause.message) })
    return () => controller.abort()
  }, [view, initialSessionId, includeTitles])
  useEffect(() => {
    if (inviting || busy || !context?.owner) return
    const controller = new AbortController()
    let pending = false
    const refresh = async () => {
      if (pending || document.visibilityState === 'hidden') return
      pending = true
      try {
        if (includeTitles) {
          const state: MemberState = await call('state', undefined, controller.signal)
          if (!controller.signal.aborted) setContext(current => current && current.state.revision < state.revision ? { ...current, state } : current)
        } else {
          const value: ManagementContext = await readContext(controller.signal)
          if (!controller.signal.aborted) setContext(current => !current || current.state.revision <= value.state.revision ? value : current)
        }
      } catch { /* Keep the last successful read while the host reconnects. */ }
      finally { pending = false }
    }
    const timer = setInterval(refresh, 10000)
    window.addEventListener('focus', refresh)
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [inviting, busy, context?.owner, view, initialSessionId, includeTitles])
  const update = async (patch: object) => {
    if (!context || busy) return
    setBusy(true); setError('')
    try {
      // New invites add an independent grant; an open form may predate another guest joining or leaving.
      const revision = 'action' in patch && patch.action === 'invite' ? (await call('state')).revision : context.state.revision
      const state: MemberState = await call('update', { ...patch, revision })
      setContext({ ...context, state })
      if (state.enabled !== context.state.enabled) ctx.get('collaborationPeopleUi')?.admissionChanged?.()
      return state
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成。')
      // An obsolete draft must never overwrite a concurrent edit on retry.
      await readContext().then(setContext).catch(() => {})
    } finally { setBusy(false) }
  }
  return { context, error, setError, busy, update }
}

export function MachineAccess({ ctx }: { ctx: any }) {
  const { context, error, busy, update } = useManagement(ctx, 'machine')
  if (!context) return <p role={error ? 'alert' : 'status'}>{error || '正在读取协作者接入状态…'}</p>
  const { members, enabled } = context.state
  const admins = members.filter(member => member.grant.permissions.length > 0)
  return <div className={css.machineAccess} data-machine-access>
    <label className={css.accessRow}><span>协作者接入 <small>{enabled ? '已开启' : '已关闭'}</small></span>
      {context.owner && <input type="checkbox" role="switch" aria-label="允许协作者接入" checked={enabled} disabled={busy}
        onChange={e => void update({ action: 'enable', enabled: e.target.checked })} />}</label>
    {context.canManage && <details><summary>管理员与访问权限</summary>
      {admins.length ? admins.map(m => <div className={css.memberRow} key={m.id}><strong>{m.name}</strong><small>宿主管理授权</small></div>) : <p>暂无额外的宿主管理授权。</p>}
      {members.length > 0 && <details><summary>撤销成员的全部访问</summary>{members.map(m => <div className={css.memberRow} key={m.id}><strong>{m.name}</strong>
        <button disabled={busy} onClick={() => { if (window.confirm('撤销 ' + m.name + ' 在此宿主上的全部访问？')) void update({ action: 'revoke', id: m.id }) }}>撤销全部访问</button></div>)}</details>}
    </details>}
    {error && <p role="alert">{error}</p>}
  </div>
}

export function MembershipPanel({ ctx, initialSessionId, onOpenSettings }: { ctx: any; initialSessionId?: string; onOpenSettings?: () => void }) {
  const linkId = useId()
  const list = ctx.get('sessions')?.list
  const sessions = useSyncExternalStore<SessionList | undefined>(list?.subscribe ?? noSubscription, list?.getSnapshot ?? noSessions)
  const [section, setSection] = useState<Section>(initialSessionId ? 'session' : 'workspace'), [filter, setFilter] = useState(initialSessionId ?? '')
  const [inviting, setInviting] = useState(false)
  const [until, setUntil] = useState('')
  const [link, setLink] = useState(''), [notice, setNotice] = useState('')
  const { context, error, setError, busy, update } = useManagement(ctx, 'panel', !list && section === 'session', initialSessionId, inviting)
  if (!context) return <div className={css.content}><p role={error ? 'alert' : 'status'}>{error || '正在读取成员…'}</p></div>
  const members = context.state.members
  const resources: Resource[] = section === 'workspace' ? [...context.workspaces] : context.workspaces.flatMap(w =>
    (w.sessions ?? []).flatMap(row => {
      if (!list) return [row]
      const summary = sessions?.byId[row.id]
      if (!summary || summary.blank || summary.origin === 'subagent') return []
      return [{ id: row.id, name: summary.title || (row.name !== row.id ? row.name : '未命名会话') }]
    }))
  // Keep existing shares manageable even after their target disappears from the host list.
  const previous = new Map<string, string>()
  for (const m of members) {
    const ids = section === 'workspace' ? m.grant.memberWorkspaces : m.grant.sharedSessions
    for (const id of ids) previous.set(id, id)
  }
  for (const invite of context.state.invites ?? []) {
    if (invite.kind === section && !invite.revoked) previous.set(invite.resource, invite.title)
  }
  for (const [id, title] of previous) {
    if (!resources.some(r => r.id === id)) resources.push({ id, name: title + '（已有分享）', previousShare: true })
  }
  const resource = filter ? resources.find(row => row.id === filter) : resources[0]
  const id = resource?.id ?? ''
  const rows = members.filter(m => membership(m.grant, section, id))
  const changeSection = (value: Section) => { setSection(value); setInviting(false); setFilter(''); setLink(''); setNotice(''); setError('') }
  const invitations = (context.state.invites ?? []).filter(i => i.kind === section && i.resource === id)
  const applicationLink = (invite: { id: string }) => (context.origin || location.origin) + '/collaboration/once/' + context.host?.id + '/' + invite.id
  const copyLink = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice('邀请链接已复制') }
    catch { setLink(value); setNotice('请选中邀请链接复制') }
  }
  const startInvite = () => {
    setFilter(id); setInviting(true); setUntil(''); setNotice(''); setLink('')
  }
  const createInvite = async () => {
    if (!context.state.enabled || !resource || resource.previousShare) return
    const state = await update({ action: 'invite', kind: section, resource: id, title: resource?.name,
      singleUse: true, recipient: null, expiresAt: until ? new Date(until).getTime() : null })
    const invite = state?.invites?.at(-1)
    if (invite) { setInviting(false); setLink(applicationLink(invite)); setNotice('邀请已创建，链接可在 7 天内接受。') }
  }
  const kind = section === 'workspace' ? '工作区' : '会话'
  return <div className={css.members} data-collaboration-members data-session-share={initialSessionId ? true : undefined}>
    <header className={css.memberHeader}>{initialSessionId && <span className={css.sessionIcon}><IconLinkOutlineRegular size={20} /></span>}<div><h3>{initialSessionId ? resource?.name ?? sessions?.byId[initialSessionId]?.title ?? '当前会话' : '成员与共享'}</h3>
      {initialSessionId && <small>{resource ? '对方填写名字后即可加入此会话。' : sessions?.byId[initialSessionId]?.blank ? '请先发送第一条消息，再分享此会话。' : '此会话暂不可分享。'}</small>}</div>
      {context.owner && context.state.enabled && !initialSessionId && !inviting && <button className={css.primaryAction} disabled={busy || !resource || resource.previousShare} onClick={startInvite}>{section === 'session' ? '邀请协作者' : '邀请成员'}</button>}
    </header>
    {!initialSessionId && <UnderlineTabs className={css.scopeTabs} tabs={sections} value={section} onChange={changeSection} label="共享范围" />}
    {!context.state.enabled && <p role="status">「{ctx.get('collaborationUi')?.connections?.currentName() || context.host?.name || '当前开发机'}」的协作者接入已关闭。{context.owner && <button type="button" onClick={onOpenSettings ?? (() => ctx.get('collaborationUi')?.openHostSettings())}>前往开启 ›</button>}</p>}
    {!initialSessionId && <label className={css.scopePicker}>{kind}<select aria-label={kind} disabled={busy} value={id} onChange={e => { setFilter(e.target.value); setInviting(false); setNotice(''); setLink('') }}>
      {!resource && <option value="">{resources.length ? '请选择' : '暂无可选'}{kind}</option>}{resources.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {link && <div className={css.shareLink}><label htmlFor={linkId}>邀请链接</label><div>
      <input id={linkId} aria-label="成员邀请链接" readOnly value={link} onFocus={e => e.target.select()} />
      <button type="button" onClick={() => void copyLink(link)}>复制邀请</button>
    </div></div>}
    {initialSessionId && context.owner && context.state.enabled && resource && !resource.previousShare && <div className={css.inviteSetup}>
      {link ? <button type="button" onClick={() => { setLink(''); setNotice(''); setUntil('') }}>再创建一条邀请</button> : <>
        <p>每条链接限一人领取，7 天内有效。</p>
        <details><summary>访问到期时间（可选）</summary><label>访问到期时间<input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} /></label></details>
        <button type="button" className={css.primaryAction} disabled={busy} onClick={() => void createInvite()}>创建邀请链接</button>
      </>}
    </div>}
    {!initialSessionId && inviting && <form className={css.memberForm} onSubmit={e => { e.preventDefault(); void createInvite() }}>
      <fieldset disabled={busy}><legend>邀请加入「{resource?.name}」</legend>
        <p>每条链接限一人加入。对方在自己的协作插件填写名字即可加入。</p>
        <label>访问到期时间（可选）<input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} /></label>
        <div className={css.memberActions}><button className={css.primaryAction} disabled={!resource || resource.previousShare}>创建邀请链接</button><button type="button" onClick={() => setInviting(false)}>取消</button></div>
      </fieldset></form>}
    {(!inviting || initialSessionId) && context.owner && <MemberInvitations invitations={invitations} members={members} busy={busy}
      copyLink={invite => { setLink(''); void copyLink(applicationLink(invite)) }}
      withdraw={id => { void update({ action: 'withdraw', id }).then(state => { if (state) setLink('') }) }} />}
    {!inviting && (rows.length > 0 || !initialSessionId && !invitations.length) && <div className={css.memberList}>{rows.map(m => <section className={css.memberRow} key={m.id} data-member-id={m.id}>
      <span className={css.monogram} aria-hidden="true">{[...m.name][0]}</span>
      <div><strong>{m.name}</strong><small>{membership(m.grant, section, id)} · {m.expiresAt === null ? '长期有效' : new Date(m.expiresAt).toLocaleString()}</small></div>
      {context.canManage && <button disabled={busy} onClick={() => {
        const key = section === 'workspace' ? 'memberWorkspaces' : 'sharedSessions'
        void update({ action: 'unshare', id: m.id, scope: key, resource: id })
      }}>撤销此{kind}授权</button>}
    </section>)}{!initialSessionId && !rows.length && !invitations.length && <p>{'尚未向成员分享此' + kind + '。'}</p>}</div>}
  </div>
}
