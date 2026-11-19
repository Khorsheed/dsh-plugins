import { useEffect, useState } from 'react'
import { PERMISSIONS, emptyGrant, type Permission, type PermissionGrant } from '../access/permissions.ts'
import type { MemberState, Account } from '../access/members.ts'
import css from './style.module.css'

interface ManagementContext {
  host?: { id: string; name: string }
  origin?: string
  sharedCanvas?: boolean
  workspaceGames?: boolean
  accountSource?: string
  accounts: { account: Account; name: string }[]
  workspaces: { id: string; name: string }[]
  settings: string[]
  owner: boolean
  canManage: boolean
  state: MemberState
}
const keyOf = (a: Account) => JSON.stringify([a.providerId, a.tenantId, a.subjectId])
const participation: Permission[] = ['sessions.read', 'sessions.write', 'sessions.create', 'workspaces.read']
function localExpiry(timestamp: number | null | undefined): string {
  if (timestamp == null) return ''
  const date = new Date(timestamp)
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function MembershipPanel({ ctx }: { ctx: any }) {
  const [context, setContext] = useState<ManagementContext>(), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [account, setAccount] = useState(''), [name, setName] = useState(''), [until, setUntil] = useState('')
  const [grant, setGrant] = useState<PermissionGrant>({ ...emptyGrant(), permissions: participation })
  const [link, setLink] = useState(''), [notice, setNotice] = useState('')
  const call = async (method: string, request?: unknown, signal?: AbortSignal) => {
    const answer = await ctx.get('connection').rpc.call('/api', 'collaborationMembers/' + method, { args: { request } }, signal)
    if (!answer.ok) throw Error(answer.error.message ?? '协作权限暂不可用。')
    return answer.value
  }
  const load = async () => { const value = await call('context'); setContext(value); return value as ManagementContext }
  useEffect(() => {
    const controller = new AbortController()
    void call('context', undefined, controller.signal).then(value => { if (!controller.signal.aborted) setContext(value) }, cause => { if (!controller.signal.aborted) setError(cause.message) })
    return () => controller.abort()
  }, [])
  const update = async (patch: object) => {
    if (!context || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const state = await call('update', { ...patch, revision: context.state.revision })
      setContext({ ...context, state }); return state as MemberState
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成。')
      await load().catch(() => {}); return
    } finally { setBusy(false) }
  }
  const selectAccount = (key: string) => {
    const member = context?.state.members.find(row => keyOf(row.account) === key)
    const identity = context?.accounts.find(row => keyOf(row.account) === key)
    setAccount(key)
    setName(member?.name ?? identity?.name ?? '')
    setGrant(member ? structuredClone(member.grant) : { ...emptyGrant(), permissions: [...participation] })
    setUntil(localExpiry(member?.expiresAt))
    setError('')
    setNotice('')
    setLink('')
  }
  const toggle = <K extends 'permissions' | 'workspaces' | 'settings'>(field: K, value: PermissionGrant[K][number], checked: boolean) => {
    setGrant(current => ({ ...current, [field]: checked ? [...current[field], value] : current[field].filter(v => v !== value) }))
  }
  if (!context) return <div className={css.content}>{error ? <p role="alert">{error}</p> : <p role="status">正在读取协作权限…</p>}</div>
  const accounts = [...context.accounts]
  for (const member of context.state.members) if (!accounts.some(row => keyOf(row.account) === keyOf(member.account))) accounts.push({ account: member.account, name: member.name })
  const selected = accounts.find(row => keyOf(row.account) === account)
  return <div className={css.content} data-collaboration-members>
    <h3>{context.host?.name ?? '此宿主'} · 共享与权限</h3>
    <p>授权只作用于此宿主。每位成员从自己的入口连接，保留自己的本地工作区与设置。</p>
    {!context.accountSource ? <p role="status">此宿主尚未连接账号服务，暂时不能邀请成员。</p> : <p>{context.accountSource}</p>}
    {context.owner && <label className={css.permission}><input type="checkbox" aria-label="允许成员连接此宿主" checked={context.state.enabled} disabled={busy || !context.accountSource} onChange={e => { void update({ action: 'enable', enabled: e.target.checked }) }} />允许成员连接此宿主</label>}
    {!context.state.enabled && <p>协作接入已关闭。已有授权保留，成员暂时无法连接。</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className={css.list}>
      {context.state.members.map(member => <section className={css.card} key={member.id} data-member-id={member.id}>
        <strong>{member.name}</strong><span>{member.grant.permissions.includes('sessions.write') ? '参与对话' : '查看'} · {member.expiresAt && member.expiresAt <= Date.now() ? '已到期' : context.state.enabled ? '已授权' : '接入已关闭'}</span>
        <span>{member.grant.workspaces.length} 个工作区 · {member.grant.sessions.length} 个指定会话</span>
        <div className={css.actions}>{context.canManage && <><button disabled={busy} onClick={() => selectAccount(keyOf(member.account))}>编辑 {member.name} 的权限</button><button disabled={busy} onClick={() => { void update({ action: 'revoke', id: member.id }) }}>撤销 {member.name} 的访问</button></>}
          {context.canManage && context.origin && context.host && <button onClick={() => setLink(`${context.origin}/?collaborationHost=${encodeURIComponent(context.host!.id)}&member=${encodeURIComponent(member.id)}`)}>获取 {member.name} 的邀请</button>}
        </div>
      </section>)}
      {!context.state.members.length && <p>尚未授权协作者。</p>}
    </div>
    {context.canManage && context.accountSource && <form className={css.form} onSubmit={event => {
      event.preventDefault(); if (!selected) return
      void update({ action: 'put', account: selected.account, name, grant, expiresAt: until ? new Date(until).getTime() : null }).then(state => {
        const member = state?.members.find(m => keyOf(m.account) === account)
        if (member && context.origin && context.host) { setLink(`${context.origin}/?collaborationHost=${encodeURIComponent(context.host.id)}&member=${encodeURIComponent(member.id)}`); setNotice('授权已保存。将下方邀请交给该账号的使用者。') }
      })
    }}>
      <h3>邀请成员／编辑授权</h3>
      <label>账号<select aria-label="协作账号" value={account} required disabled={busy} onChange={e => selectAccount(e.target.value)}><option value="">选择已验证的账号</option>{accounts.map(a => <option value={keyOf(a.account)} key={keyOf(a.account)}>{a.name}</option>)}</select></label>
      <label>显示名称<input aria-label="成员显示名称" value={name} required maxLength={80} onChange={e => setName(e.target.value)} /></label>
      <div className={css.actions}><button type="button" onClick={() => setGrant(g => ({ ...g, permissions: participation }))}>参与协作</button><button type="button" onClick={() => setGrant(g => ({ ...g, permissions: ['sessions.read', 'workspaces.read'] }))}>仅查看</button></div>
      <fieldset><legend>可访问工作区</legend>{context.workspaces.map(w => <label className={css.permission} key={w.id}><input type="checkbox" checked={grant.workspaces.includes(w.id)} onChange={e => toggle('workspaces', w.id, e.target.checked)} />{w.name}</label>)}{!context.workspaces.length && <p>请先在此宿主创建工作区。</p>}</fieldset>
      <fieldset><legend>允许的操作</legend>{(Object.keys(PERMISSIONS) as Permission[]).filter(p => grant.permissions.includes(p) || ((p !== 'game.tune' || context.workspaceGames) && (!p.startsWith('canvas.') || context.sharedCanvas))).map(p => <label className={css.permission} key={p}><input type="checkbox" aria-label={PERMISSIONS[p][0]} checked={grant.permissions.includes(p)} onChange={e => toggle('permissions', p, e.target.checked)} />{PERMISSIONS[p][0]}</label>)}</fieldset>
      {grant.permissions.includes('settings.write') && <fieldset><legend>允许修改的设置／插件配置</legend>{context.settings.map(ns => <label className={css.permission} key={ns}><input type="checkbox" checked={grant.settings.includes(ns)} onChange={e => toggle('settings', ns, e.target.checked)} />{ns}</label>)}</fieldset>}
      {(grant.permissions.includes('credentials.read') || grant.permissions.includes('credentials.write')) && <label>允许管理的凭据名称（每行一个，不填写密钥值）<textarea aria-label="授权凭据名称" value={grant.credentials.join('\n')} placeholder="DEEPSEEK_API_KEY" onChange={e => setGrant(g => ({ ...g, credentials: e.target.value.split('\n').filter(Boolean) }))} /></label>}
      <label>授权到期时间（可不填）<input aria-label="授权到期时间" type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} /></label>
      <p>查看设置会显示此宿主全部脱敏配置；修改设置和凭据仅限所选项。参与对话使用目标 Agent 已配置的工具权限。安装插件和管理自动化可能执行宿主代码，请只授予可信管理员。</p>
      {selected && <section className={css.card} aria-label="本次授权">
        <strong>{selected.name} 将获得的权限</strong>
        <span>工作区 · {grant.workspaces.map(id => context.workspaces.find(row => row.id === id)?.name ?? id).join('、') || '未选择'}</span>
        {context.workspaceGames && grant.workspaces.length > 0 && grant.permissions.includes('workspaces.read') && grant.permissions.includes('sessions.read') &&
          <span>工作区游戏 · {grant.permissions.includes('game.tune') ? '可试玩和调参' : '可试玩'}</span>}
        {context.sharedCanvas && grant.permissions.includes('canvas.read') && grant.permissions.includes('sessions.read') &&
          <span>共享会话绑定的画布 · {grant.permissions.includes('canvas.edit') ? '可查看和修改文字卡片' : '仅查看文字卡片'}。更换绑定后指向新画布。</span>}
        {!!grant.sessions.length && <span>指定会话 · {grant.sessions.join('、')}</span>}
        <span>操作 · {grant.permissions.map(permission => PERMISSIONS[permission][0]).join('、') || '未选择'}</span>
        {grant.permissions.includes('settings.write') && <span>设置 · {grant.settings.join('、') || '未选择'}</span>}
        {(grant.permissions.includes('credentials.read') || grant.permissions.includes('credentials.write')) && <span>凭据名称 · {grant.credentials.join('、') || '未选择'}</span>}
        <span>有效期 · {until ? until.replace('T', ' ') : '长期有效'}</span>
      </section>}
      <button disabled={busy || !context.state.enabled} type="submit">{busy ? '正在保存…' : '保存成员授权'}</button>
    </form>}
    {link && <section className={css.card}><label>账号专属邀请<input aria-label="成员邀请链接" readOnly value={link} /></label><button onClick={() => { void navigator.clipboard.writeText(link).then(() => setNotice('邀请已复制。'), () => setNotice('请选中上方链接并复制。')) }}>复制邀请</button><p>链接本身不授予权限，接收者须通过自己的已验证账号连接。</p></section>}
  </div>
}
