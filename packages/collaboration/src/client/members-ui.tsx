import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { PERMISSIONS, emptyGrant, type Permission, type PermissionGrant } from '../access/permissions.ts'
import type { MemberState, Account, Member } from '../access/members.ts'
import { MemberInvitations } from './member-invitations.tsx'
import css from './style.module.css'

interface Resource { id: string; name: string; previousShare?: boolean }
type SessionList = { byId: Record<string, { blank: boolean; origin?: string; title?: string }> }
const noSessions = () => undefined
const noSubscription = () => () => {}
interface ManagementContext {
  host?: Resource
  origin?: string
  accountSource?: string
  accounts: { account: Account; name: string }[]
  workspaces: (Resource & { sessions?: Resource[] })[]
  settings: string[]
  owner: boolean
  canManage: boolean
  state: MemberState
}
const keyOf = (a: Account) => JSON.stringify([a.providerId, a.tenantId, a.subjectId])
const sections = [{ id: 'workspace', label: '工作区成员' }, { id: 'session', label: '会话分享' }, { id: 'host', label: '宿主管理' }] as const
type Section = typeof sections[number]['id']
const administrative = Object.keys(PERMISSIONS) as Permission[]
function localExpiry(timestamp: number | null | undefined): string {
  if (timestamp == null) return ''
  const date = new Date(timestamp)
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
function membership(grant: PermissionGrant, section: Section, id: string): string {
  if (section === 'host') return grant.permissions.length ? '宿主管理' : ''
  if (section === 'workspace') return grant.memberWorkspaces.includes(id) ? '工作区成员' : ''
  return grant.sharedSessions.includes(id) ? '会话分享' : ''
}
function changeScope(grant: PermissionGrant, section: 'workspace' | 'session', id: string, include: boolean): PermissionGrant {
  const key = section === 'workspace' ? 'memberWorkspaces' : 'sharedSessions'
  return { ...grant, [key]: [...grant[key].filter(value => value !== id), ...(include ? [id] : [])] }
}

export function MembershipPanel({ ctx, initialSessionId }: { ctx: any; initialSessionId?: string }) {
  const linkId = useId()
  const list = ctx.get('sessions')?.list
  const sessions = useSyncExternalStore<SessionList | undefined>(list?.subscribe ?? noSubscription, list?.getSnapshot ?? noSessions)
  const [context, setContext] = useState<ManagementContext>(), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [section, setSection] = useState<Section>(initialSessionId ? 'session' : 'workspace'), [filter, setFilter] = useState(initialSessionId ?? '')
  const [inviting, setInviting] = useState(false)
  const [editing, setEditing] = useState(false), [account, setAccount] = useState('')
  const [name, setName] = useState(''), [until, setUntil] = useState('')
  const [grant, setGrant] = useState<PermissionGrant>(emptyGrant)
  const [link, setLink] = useState(''), [notice, setNotice] = useState('')
  const call = async (method: string, request?: unknown, signal?: AbortSignal) => {
    const answer = await ctx.get('connection').rpc.call('/api', 'collaborationMembers/' + method, { args: { request } }, signal)
    if (!answer.ok) throw Error(answer.error.message ?? '协作权限暂不可用。')
    return answer.value
  }
  useEffect(() => {
    const controller = new AbortController()
    void call('context', undefined, controller.signal).then(value => { if (!controller.signal.aborted) setContext(value) }, cause => { if (!controller.signal.aborted) setError(cause.message) })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (editing || inviting || busy || !context?.owner) return
    const controller = new AbortController()
    const refresh = () => { if (document.visibilityState !== 'hidden') void call('context', undefined, controller.signal)
      .then(value => { if (!controller.signal.aborted) setContext(current => !current || current.state.revision <= value.state.revision ? value : current) }).catch(() => {}) }
    const timer = setInterval(refresh, 10000)
    window.addEventListener('focus', refresh)
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [editing, inviting, busy, context?.owner])
  const update = async (patch: object) => {
    if (!context || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      // New invites add an independent grant; an open form may predate another guest joining or leaving.
      const revision = 'action' in patch && patch.action === 'invite' ? (await call('context')).state.revision : context.state.revision
      const state: MemberState = await call('update', { ...patch, revision })
      setContext({ ...context, state }); return state
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成。')
      // An obsolete draft must never overwrite a concurrent edit on retry.
      setEditing(false)
      await call('context').then(setContext).catch(() => {})
    } finally { setBusy(false) }
  }
  if (!context) return <div className={css.content}><p role={error ? 'alert' : 'status'}>{error || '正在读取成员…'}</p></div>
  const members = context.state.members
  const accounts = [...context.accounts]
  for (const m of members) if (m.account.providerId !== 'dsh-guest' && !accounts.some(a => keyOf(a.account) === keyOf(m.account))) accounts.push(m)
  const resources: Resource[] = section === 'workspace' ? [...context.workspaces] : context.workspaces.flatMap(w =>
    (w.sessions ?? []).flatMap(row => {
      if (!list) return [row]
      const summary = sessions?.byId[row.id]
      if (!summary || summary.blank || summary.origin === 'subagent') return []
      return [{ id: row.id, name: summary.title || (row.name !== row.id ? row.name : '未命名会话') }]
    }))
  // Keep existing shares manageable even after their target disappears from the host list.
  if (section !== 'host') {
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
  }
  const resource = filter ? resources.find(row => row.id === filter) : resources[0]
  const id = resource?.id ?? ''
  const status = membership(grant, section, id)
  const selected = accounts.find(a => keyOf(a.account) === account)
  const selectedMember = members.find(m => keyOf(m.account) === account)
  const rows = members.filter(m => membership(m.grant, section, id))
  const choose = (key: string, invite: boolean) => {
    const m = members.find(row => keyOf(row.account) === key)
    let next = m ? structuredClone(m.grant) : emptyGrant()
    if (invite && key && section !== 'host' && id && !membership(next, section, id)) next = changeScope(next, section, id, true)
    setAccount(key); setName(m?.name ?? accounts.find(a => keyOf(a.account) === key)?.name ?? '')
    setGrant(next); setUntil(localExpiry(m?.expiresAt)); setLink(''); setError(''); setNotice(''); setEditing(true)
  }
  const changeSection = (value: Section) => { setSection(value); setInviting(false); setFilter(''); setEditing(false); setLink(''); setNotice(''); setError('') }
  const inviteLink = (m: Member) => context.origin && context.host ? context.origin + '/?collaborationHost=' + encodeURIComponent(context.host.id) + '&member=' + encodeURIComponent(m.id) : ''
  const editPermission = (p: Permission, enabled: boolean) => setGrant(g => ({ ...g, permissions: enabled ? [...g.permissions, p] : g.permissions.filter(value => value !== p) }))
  const save = async () => {
    if (!selected) return
    const state = await update({ action: 'put', account: selected.account, name, grant, expiresAt: until ? new Date(until).getTime() : null })
    const m = state?.members.find(row => keyOf(row.account) === account)
    if (m) { setEditing(false); setNotice('已保存 ' + m.name + ' 的授权'); setLink(inviteLink(m)) }
  }
  const invitations = (context.state.invites ?? []).filter(i => i.kind === section && i.resource === id)
  const applicationLink = (invite: { id: string; title: string; singleUse?: true }) => invite.singleUse
    ? (context.origin || location.origin) + '/collaboration/once/' + context.host?.id + '/' + invite.id
    : context.origin + '/collaboration/join/' + context.host?.id + '/' + invite.id + '#' + new URLSearchParams({ title: invite.title })
  const copyLink = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice('邀请链接已复制') }
    catch { setLink(value); setNotice('请选中邀请链接复制') }
  }
  const startInvite = () => {
    if (!context.owner || section === 'host') { choose('', true); return }
    setFilter(id); setInviting(true); setAccount(''); setUntil(''); setNotice(''); setLink('')
  }
  const createInvite = async () => {
    if (!resource || resource.previousShare) return
    const state = await update({ action: 'invite', kind: section, resource: id, title: resource?.name,
      singleUse: true, recipient: null, expiresAt: until ? new Date(until).getTime() : null })
    const invite = state?.invites?.at(-1)
    if (invite) { setInviting(false); setLink(applicationLink(invite)); setNotice('邀请已创建，链接可在 7 天内接受。') }
  }
  const kind = section === 'workspace' ? '工作区' : '会话'
  return <div className={css.members} data-collaboration-members data-session-share={initialSessionId ? true : undefined}>
    <header className={css.memberHeader}><div><h3>{initialSessionId ? resource?.name ?? sessions?.byId[initialSessionId]?.title ?? '当前会话' : '成员与共享'}</h3>
      {initialSessionId && <small>{resource ? '每条邀请链接仅限一人加入此会话。' : '此会话暂不可分享。'}</small>}</div>
      {context.canManage && !editing && !inviting && <button className={css.primaryAction} disabled={busy || !context.state.enabled || (section === 'host' && !context.accountSource) || (section !== 'host' && (!resource || resource.previousShare))} onClick={startInvite}>{initialSessionId ? '邀请协作者' : section === 'host' ? '添加管理授权' : section === 'session' ? '分享会话' : '邀请成员'}</button>}
    </header>
    {!initialSessionId && <UnderlineTabs className={css.scopeTabs} tabs={sections} value={section} onChange={changeSection} label="共享范围" />}
    {section === 'host' && <section className={css.memberBlock}>
      {context.owner && <label className={css.checkRow}><input type="checkbox" checked={context.state.enabled} disabled={busy} onChange={e => { void update({ action: 'enable', enabled: e.target.checked }) }} />允许成员连接此宿主</label>}
      {context.accountSource && <small>账号服务 · {context.accountSource}</small>}
    </section>}
    {!context.state.enabled && <p role="status">成员接入已关闭，可在协作插件的「宿主管理」开启。</p>}
    {!initialSessionId && section !== 'host' && <label className={css.scopePicker}>{kind}<select aria-label={kind} disabled={busy} value={id} onChange={e => { setFilter(e.target.value); setEditing(false); setInviting(false); setNotice(''); setLink('') }}>
      {!resource && <option value="">{resources.length ? '请选择' : '暂无可选'}{kind}</option>}{resources.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {link && <div className={css.shareLink}><label htmlFor={linkId}>邀请链接</label><div>
      <input id={linkId} aria-label="成员邀请链接" readOnly value={link} onFocus={e => e.target.select()} />
      <button type="button" onClick={() => void copyLink(link)}>复制邀请</button>
    </div></div>}
    {inviting && <form className={css.memberForm} onSubmit={e => { e.preventDefault(); void createInvite() }}>
      <fieldset disabled={busy}><legend>邀请加入「{resource?.name}」</legend>
        <p>每条链接限一人加入。对方在自己的协作插件填写名字即可加入。</p>
        <label>访问到期时间（可选）<input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} /></label>
        <div className={css.memberActions}><button className={css.primaryAction} disabled={!resource || resource.previousShare}>创建邀请链接</button><button type="button" onClick={() => setInviting(false)}>取消</button></div>
      </fieldset></form>}
    {!editing && !inviting && context.owner && <MemberInvitations invitations={invitations} members={members} busy={busy}
      recipientName={recipient => accounts.find(a => keyOf(a.account) === keyOf(recipient))?.name ?? recipient.subjectId}
      copyLink={invite => { setLink(''); void copyLink(applicationLink(invite)) }}
      approve={(id, account) => { void update({ action: 'approve', id, account }) }}
      withdraw={id => { void update({ action: 'withdraw', id }).then(state => { if (state) setLink('') }) }} />}
    {!editing && !inviting && (rows.length > 0 || !invitations.length) && <div className={css.memberList}>{rows.map(m => <section className={css.memberRow} key={m.id} data-member-id={m.id}>
      <span className={css.monogram} aria-hidden="true">{[...m.name][0]}</span>
      <div><strong>{m.name}</strong><small>{membership(m.grant, section, id)} · {m.expiresAt === null ? '长期有效' : new Date(m.expiresAt).toLocaleString()}</small></div>
      {context.canManage && <button onClick={() => choose(keyOf(m.account), false)}>编辑 {m.name} 的权限</button>}
    </section>)}{!rows.length && !invitations.length && <p>{section === 'host' ? '暂无额外的宿主管理授权。' : '尚未向成员分享此' + kind + '。'}</p>}</div>}
    {editing && <form className={css.memberForm} onSubmit={event => { event.preventDefault(); void save() }}>
      <fieldset disabled={busy}><legend>{section === 'host' ? '管理授权' : resource?.name}</legend>
        <label>成员账号<select aria-label="协作账号" value={account} required onChange={e => choose(e.target.value, true)}><option value="">选择账号</option>{accounts.map(a => <option key={keyOf(a.account)} value={keyOf(a.account)}>{a.name}</option>)}</select></label>
        {section !== 'host' && <div className={css.scopeChoice}>
          <label className={css.checkRow}><input type="checkbox" aria-label={resource?.name} checked={status !== ''} onChange={e => setGrant(changeScope(grant, section, id, e.target.checked))} />
            <span><strong>{section === 'workspace' ? '加入工作区' : '分享此会话'}</strong>
            <small>{section === 'workspace' ? '浏览项目文件和图片，在已有会话或新会话中与 Agent 共同修改项目。' : '查看对话、已分享的图片与画布，试玩会话绑定的游戏，给大家留言。'}</small></span></label>
        </div>}
        {section === 'host' && <>
          {administrative.map(p => <label className={css.checkRow} key={p}><input type="checkbox" checked={grant.permissions.includes(p)} onChange={e => editPermission(p, e.target.checked)} />{PERMISSIONS[p][0]}</label>)}
          {grant.permissions.includes('settings.write') && <fieldset><legend>允许修改的设置</legend>{[...new Set([...context.settings, ...grant.settings])].map(ns => <label className={css.checkRow} key={ns}><input type="checkbox" checked={grant.settings.includes(ns)} onChange={e => setGrant({ ...grant, settings: e.target.checked ? [...grant.settings, ns] : grant.settings.filter(v => v !== ns) })} />{ns}</label>)}</fieldset>}
          {(grant.permissions.includes('credentials.read') || grant.permissions.includes('credentials.write')) && <label>允许管理的凭据名称<textarea value={grant.credentials.join('\n')} onChange={e => setGrant({ ...grant, credentials: e.target.value.split('\n').filter(Boolean) })} /></label>}
        </>}
        <details><summary>账号与有效期</summary><label>显示名称<input required value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
        <label>此账号在宿主上的授权到期时间<input type="datetime-local" aria-label="授权到期时间" value={until} onChange={e => setUntil(e.target.value)} /></label></details>
        {selected && <p aria-label="本次授权">{selected.name} · {section === 'host' ? '宿主管理' : (resource?.name ?? '') + ' · ' + (status || '移除访问')}</p>}
        <div className={css.memberActions}><button className={css.primaryAction} disabled={!selected || !context.state.enabled || (!selectedMember && (!status || section === 'host' && !grant.permissions.length))}>保存成员授权</button><button type="button" onClick={() => setEditing(false)}>取消</button>
        {selectedMember && inviteLink(selectedMember) && <button type="button" onClick={() => setLink(inviteLink(selectedMember))}>获取邀请链接</button>}</div>
      </fieldset>
    </form>}
    {section === 'host' && context.canManage && members.length > 0 && <details className={css.memberBlock}><summary>撤销账号的全部访问</summary>{members.map(m => <div className={css.memberRow} key={m.id}><strong>{m.name}</strong><button disabled={busy} onClick={() => { if (window.confirm('撤销 ' + m.name + ' 在此宿主上的全部访问？')) void update({ action: 'revoke', id: m.id }).then(state => { if (state) { setEditing(false); setLink('') } }) }}>撤销全部访问</button></div>)}</details>}

  </div>
}
