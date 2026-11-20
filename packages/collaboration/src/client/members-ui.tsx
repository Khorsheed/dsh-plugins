import { useEffect, useState } from 'react'
import { UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { PERMISSIONS, emptyGrant, type Permission, type PermissionGrant } from '../access/permissions.ts'
import type { MemberState, Account, Member } from '../access/members.ts'
import css from './style.module.css'

interface Resource { id: string; name: string }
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
const administrative = (Object.keys(PERMISSIONS) as Permission[]).filter(p => /^(plugins|settings|credentials|automation|members)\./.test(p))
function localExpiry(timestamp: number | null | undefined): string {
  if (timestamp == null) return ''
  const date = new Date(timestamp)
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
function membership(grant: PermissionGrant, section: Section, id: string): string {
  if (section === 'host') return grant.permissions.some(p => administrative.includes(p)) ? '宿主管理' : ''
  if (section === 'workspace') {
    if (grant.memberWorkspaces?.includes(id)) return '工作区成员'
    if (grant.workspaces.includes(id)) return '原有授权'
  } else {
    if (grant.sharedSessions?.includes(id)) return '会话分享'
    if (grant.sessions.includes(id)) return '原有授权'
  }
  return ''
}
function changeScope(grant: PermissionGrant, section: 'workspace' | 'session', id: string, include: boolean): PermissionGrant {
  const key = section === 'workspace' ? 'memberWorkspaces' : 'sharedSessions'
  const legacy = section === 'workspace' ? 'workspaces' : 'sessions'
  return { ...grant, [key]: [...(grant[key] ?? []).filter(value => value !== id), ...(include ? [id] : [])],
    [legacy]: grant[legacy].filter(value => value !== id) }
}

export function MembershipPanel({ ctx, initialSessionId }: { ctx: any; initialSessionId?: string }) {
  const [context, setContext] = useState<ManagementContext>(), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [section, setSection] = useState<Section>(initialSessionId ? 'session' : 'workspace'), [filter, setFilter] = useState(initialSessionId ?? '')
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
  const update = async (patch: object) => {
    if (!context || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const state: MemberState = await call('update', { ...patch, revision: context.state.revision })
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
  for (const m of members) if (!accounts.some(a => keyOf(a.account) === keyOf(m.account))) accounts.push(m)
  const resources = section === 'workspace' ? [...context.workspaces] : context.workspaces.flatMap(w => w.sessions ?? [])
  // Keep orphaned legacy scopes visible so their owner can remove them.
  if (section !== 'host') for (const m of members) {
    const ids = section === 'workspace' ? [...m.grant.workspaces, ...m.grant.memberWorkspaces ?? []] : [...m.grant.sessions, ...m.grant.sharedSessions ?? []]
    for (const id of ids) if (!resources.some(r => r.id === id)) resources.push({ id, name: id })
  }
  const resource = resources.find(row => row.id === filter) ?? resources[0]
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
  const changeSection = (value: Section) => { setSection(value); setFilter(''); setEditing(false); setLink(''); setNotice(''); setError('') }
  const inviteLink = (m: Member) => context.origin && context.host ? context.origin + '/?collaborationHost=' + encodeURIComponent(context.host.id) + '&member=' + encodeURIComponent(m.id) : ''
  const editPermission = (p: Permission, enabled: boolean) => setGrant(g => ({ ...g, permissions: enabled ? [...g.permissions, p] : g.permissions.filter(value => value !== p) }))
  const save = async () => {
    if (!selected) return
    const state = await update({ action: 'put', account: selected.account, name, grant, expiresAt: until ? new Date(until).getTime() : null })
    const m = state?.members.find(row => keyOf(row.account) === account)
    if (m) { setEditing(false); setNotice('已保存 ' + m.name + ' 的授权'); setLink(inviteLink(m)) }
  }
  const kind = section === 'workspace' ? '工作区' : '会话'
  return <div className={css.members} data-collaboration-members>
    <header className={css.memberHeader}><h3>成员与共享</h3>
      {context.canManage && !editing && <button className={css.primaryAction} disabled={busy || !context.state.enabled || !context.accountSource || (section !== 'host' && !resource)} onClick={() => choose('', true)}>{section === 'host' ? '添加管理授权' : section === 'session' ? '分享会话' : '邀请成员'}</button>}
    </header>
    <UnderlineTabs tabs={[...sections]} value={section} onChange={changeSection} label="共享范围" />
    {section === 'host' && <section className={css.memberBlock}>
      {context.owner && <label className={css.checkRow}><input type="checkbox" checked={context.state.enabled} disabled={busy || !context.accountSource} onChange={e => { void update({ action: 'enable', enabled: e.target.checked }) }} />允许成员连接此宿主</label>}
      {context.accountSource && <small>账号服务 · {context.accountSource}</small>}
    </section>}
    {!context.accountSource && <p role="status">此宿主尚未连接账号服务。</p>}
    {!context.state.enabled && <p role="status">成员接入已关闭，可在「宿主管理」开启。</p>}
    {section !== 'host' && <label className={css.scopePicker}>{kind}<select aria-label={kind} disabled={busy} value={id} onChange={e => { setFilter(e.target.value); setEditing(false); setNotice(''); setLink('') }}>
      {!resources.length && <option value="">暂无可选{kind}</option>}{resources.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!editing && <div className={css.memberList}>{rows.map(m => <section className={css.memberRow} key={m.id} data-member-id={m.id}>
      <span className={css.monogram} aria-hidden="true">{[...m.name][0]}</span>
      <div><strong>{m.name}</strong><small>{membership(m.grant, section, id)} · {m.expiresAt === null ? '长期有效' : new Date(m.expiresAt).toLocaleString()}</small></div>
      {context.canManage && <button onClick={() => choose(keyOf(m.account), false)}>编辑 {m.name} 的权限</button>}
    </section>)}{!rows.length && <p>{section === 'host' ? '暂无额外的宿主管理授权。' : '尚未向成员分享此' + kind + '。'}</p>}</div>}
    {editing && <form className={css.memberForm} onSubmit={event => { event.preventDefault(); void save() }}>
      <fieldset disabled={busy}><legend>{section === 'host' ? '管理授权' : resource?.name}</legend>
        <label>成员账号<select aria-label="协作账号" value={account} required onChange={e => choose(e.target.value, true)}><option value="">选择账号</option>{accounts.map(a => <option key={keyOf(a.account)} value={keyOf(a.account)}>{a.name}</option>)}</select></label>
        {section !== 'host' && <div className={css.scopeChoice}>
          <label className={css.checkRow}><input type="checkbox" aria-label={resource?.name} checked={status !== ''} onChange={e => setGrant(changeScope(grant, section, id, e.target.checked))} />
            <span><strong>{status === '原有授权' ? '保留原有授权' : section === 'workspace' ? '加入工作区' : '分享此会话'}</strong>
            <small>{status === '原有授权' ? '沿用该成员已保存的操作范围。' : section === 'workspace' ? '浏览项目文件和图片，在已有会话或新会话中与 Agent 共同修改项目。' : '查看对话、已分享的图片与画布，试玩会话绑定的游戏，给大家留言。'}</small></span></label>
          {status === '原有授权' && <button type="button" onClick={() => setGrant(changeScope(grant, section, id, true))}>{section === 'workspace' ? '升级为工作区成员' : '改为会话分享'}</button>}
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
    {link && <label>账号专属邀请<input aria-label="成员邀请链接" readOnly value={link} onFocus={e => e.target.select()} /><button onClick={() => { void navigator.clipboard.writeText(link).then(() => setNotice('邀请已复制'), () => setNotice('请选中链接复制')) }}>复制邀请</button></label>}
  </div>
}
