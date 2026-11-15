import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { PanelRoot, PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { Connections, type ConnectionAdapter, type ConnectionState } from './connections.ts'
import css from './style.module.css'
import { loadRegistry, loadView } from './registry-client.ts'
import { applyInvitations } from './invitation-ui.tsx'
import { applyPeople } from './people-ui.tsx'
import { MembershipPanel } from './members-ui.tsx'

export interface CollaborationUi {
  connections: Connections
  registerAdapter(adapter: ConnectionAdapter): () => void
  openManager(): void
}

const labels: Record<ConnectionState, string> = { saved: '已保存 · 尚未验证', checking: '正在检查…', ready: '已验证', authenticated: '认证已验证', 'sign-in-required': '需要授权', unavailable: '暂不可用', unsupported: '暂不支持此连接' }
export const inject = ['slots']

/** Decorates public seats only; the original workspace browser remains intact. */
export function apply(ctx: any): void {
  // The official viewer receives owner bundles too; management is not a participant surface.
  if ((globalThis as any).__DSH_LIVESHARE_VIEWER__ && !(globalThis as any).__DSH_COLLABORATION_VIEW__) return
  applyPeople(ctx)
  if (!(globalThis as any).__DSH_LIVESHARE_VIEWER__) applyInvitations(ctx)
  let storage: Storage
  try { storage = localStorage } catch {
    storage = { getItem: () => null, setItem: () => { throw Error('浏览器无法保存连接，请检查存储权限。') } } as unknown as Storage
  }
  const connections = new Connections(storage)
  let managing = false
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  const setManaging = (value: boolean) => { managing = value; for (const listener of listeners) listener() }
  const entryMode = (globalThis as any).__DSH_COLLABORATION_ENTRY__ === true
  const viewMode = !!(globalThis as any).__DSH_COLLABORATION_VIEW__
  const participantView = viewMode && !!(globalThis as any).__DSH_LIVESHARE_VIEWER__
  let registryStatus = entryMode || viewMode ? 'loading' : 'legacy'
  let registryError = ''
  ctx.effect(() => {
    if (!entryMode && !viewMode) return
    const controller = new AbortController()
    void (viewMode ? loadView : loadRegistry)(connections, controller.signal).then(() => { registryStatus = 'ready' }).catch(error => {
      registryStatus = 'error'; registryError = error instanceof Error ? error.message : '入口配置暂不可用。'
    }).finally(() => { if (!controller.signal.aborted) for (const listener of listeners) listener() })
    return () => controller.abort()
  })
  const ui: CollaborationUi = { connections, registerAdapter: adapter => connections.registerAdapter(adapter), openManager: () => {
    const navigation = ctx.get('pluginNavigation')
    if (viewMode) setManaging(true)
    else if (navigation) navigation.openList()
    else setManaging(true)
  } }
  ctx.provide('collaborationUi', ui)
  ctx.effect(() => () => connections.dispose())

  const blocked = (): string => {
    const sessions = ctx.get('sessions'), list = sessions?.list.getSnapshot()
    const current = list && (Object.values(list.byId) as any[]).find(row => row.retainedBy?.mainView > 0)
    const state = current && ctx.get('conversation')?.input.for(sessions.scope(current.id)).state.getSnapshot()
    if (state?.attachmentIds.length) return '有未发送的附件，请先发送或移除后再切换。'
    if (state && !['plain', 'claimed'].includes(state.phase)) return '消息正在提交，请等待提交结果后再切换。'
    return ''
  }
  const open = (id: string) => {
    const reason = blocked()
    if (reason) throw Error(reason)
    connections.open(id, address => location.assign(address))
  }
  ctx.effect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (blocked()) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  })

  function Manager() {
    const [section, setSection] = useState<'connections' | 'members'>('connections')
    const status = useSyncExternalStore(subscribe, () => registryStatus)
    const snapshot = useSyncExternalStore(connections.subscribe, connections.getSnapshot)
    const [joining, setJoining] = useState(false)
    const [name, setName] = useState(''), [address, setAddress] = useState(''), [error, setError] = useState('')
    const [editing, setEditing] = useState<string | null>(null), [rename, setRename] = useState('')
    const [saving, setSaving] = useState(false)
    const [authorizing, setAuthorizing] = useState<string | null>(null), [loginUrl, setLoginUrl] = useState('')
    const attempt = async (action: () => void | Promise<void>) => { try { await action(); setError('') } catch (error) { setError(error instanceof Error ? error.message : '操作失败，请重试。') } }
    const saveName = async (id: string) => {
      if (saving) return
      setSaving(true)
      try { await connections.rename(id, rename); setEditing(null); setError('') }
      catch (error) { setError(error instanceof Error ? error.message : '保存名称失败，请重试。') }
      finally { setSaving(false) }
    }
    if (status === 'loading') return <PanelRoot><p role="status">正在读取入口配置…</p></PanelRoot>
    if (status === 'error') return <PanelRoot><p role="alert">{registryError} 请刷新后重试。</p></PanelRoot>
    if (viewMode) return <PanelRoot className={css.panel}><div className={css.content}><p>当前工作区、插件与设置属于所选宿主；开发机连接由你的入口管理。</p><button onClick={() => { const entry = snapshot.destinations.find(d => d.id === snapshot.entryId); if (entry) open(entry.id) }}>返回入口管理连接</button></div>{!(globalThis as any).__DSH_LIVESHARE_VIEWER__ && <MembershipPanel ctx={ctx} />}</PanelRoot>
    return <PanelRoot className={css.panel}>
      <div className={css.actions}><button onClick={() => setSection('connections')} aria-pressed={section === 'connections'}>开发机连接</button><button onClick={() => setSection('members')} aria-pressed={section === 'members'}>此宿主的共享与权限</button></div>
      {section === 'members' ? <MembershipPanel ctx={ctx} /> : <>
      <div className={css.content} data-collaboration-manager>
        <p>{entryMode ? '连接配置保存在此入口宿主。保存地址不会授予目标访问权限。' : '手动添加的地址保存于此浏览器；入口提供的开发机由入口管理。保存地址不会授予访问权限，请在目标页面完成登录。'}</p>
        {snapshot.descriptions.map(text => <p key={text} role="note">{text}</p>)}
        <div className={css.actions}><button type="button" aria-pressed={!joining} onClick={() => { setJoining(false); setAddress(''); setError('') }}>添加自己的开发机</button>{connections.canJoin() && <button type="button" aria-pressed={joining} onClick={() => { setJoining(true); setAddress(''); setError('') }}>接受协作邀请</button>}</div>
        <form className={css.form} onSubmit={event => { event.preventDefault(); void attempt(async () => { if (joining) await connections.join(name, address); else await connections.add(name, address); setName(''); setAddress('') }) }}>
          <label>{joining ? '协作名称' : '开发机名称'}<input aria-label={joining ? '协作名称' : '开发机名称'} value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="例如：云端游戏开发机" required /></label>
          <label>{joining ? '邀请链接' : '访问地址'}<input aria-label={joining ? '协作邀请链接' : '开发机访问地址'} value={address} onChange={e => setAddress(e.target.value)} placeholder="https://…" type="url" required /></label>
          <button type="submit">{joining ? '接受邀请' : '添加开发机'}</button>
        </form>
        {error && <p role="alert">{error}</p>}
        {!snapshot.destinations.length && <p>还没有添加开发机。本地工作区可以照常使用。</p>}
        <div className={css.list}>
          {snapshot.destinations.map(destination => <section key={destination.id} className={css.card} data-connection-id={destination.id}>
            {editing === destination.id ? <form onSubmit={e => { e.preventDefault(); void saveName(destination.id) }}>
              <input aria-label="连接新名称" value={rename} maxLength={80} onChange={e => setRename(e.target.value)} required />
              <button type="submit" disabled={saving}>保存名称</button><button type="button" disabled={saving} onClick={() => setEditing(null)}>取消</button>
            </form> : <strong>{destination.name}</strong>}
            <span className={css.address}>{destination.kind === 'share' ? '协作会话 · ' : ''}{destination.address}</span>
            <span role="status">{labels[snapshot.statuses[destination.id]?.state ?? 'saved']}</span>
            {snapshot.statuses[destination.id]?.detail && <p>{snapshot.statuses[destination.id]?.detail}</p>}
            <div className={css.actions}>
              <button disabled={saving} onClick={() => attempt(() => open(destination.id))}>{destination.kind === 'share' ? '进入协作' : '打开开发机'}</button>
              <button disabled={saving || snapshot.statuses[destination.id]?.state === 'checking'} onClick={() => { void connections.check(destination.id).catch(() => setError('连接已移除。')) }}>检查连接</button>
              {connections.canAuthorize(destination.id) && <>
                <button disabled={saving} onClick={() => { setAuthorizing(destination.id); setLoginUrl(''); setError('') }}>授权连接</button>
                <button disabled={saving} onClick={() => attempt(async () => { setSaving(true); try { await connections.disconnect(destination.id) } finally { setSaving(false) } })}>断开授权</button>
              </>}
              {connections.canRename(destination.id) && <button disabled={saving} onClick={() => { setEditing(destination.id); setRename(destination.name) }}>重命名</button>}
              {connections.canRemove(destination.id) && <button disabled={saving} onClick={() => attempt(() => connections.remove(destination.id))}>移除连接</button>}
            </div>
            {authorizing === destination.id && <form className={css.form} onSubmit={e => {
              e.preventDefault()
              if (saving) return
              const submitted = loginUrl; setLoginUrl(''); setSaving(true)
              void attempt(async () => { try { await connections.authorize(destination.id, submitted); setAuthorizing(null) } finally { setSaving(false) } })
            }}>
              <p>授权此入口管理你自己的开发机，包括会话、文件与模型设置。此处不是邀请协作者加入 Room。</p>
              <label>目标启动登录链接<input aria-label="目标启动登录链接" type="password" autoComplete="off" value={loginUrl} onChange={e => setLoginUrl(e.target.value)} maxLength={4096} required /></label>
              <button type="submit" disabled={saving}>确认授权</button>
              <button type="button" disabled={saving} onClick={() => { setAuthorizing(null); setLoginUrl('') }}>取消授权</button>
            </form>}
          </section>)}
        </div>
        <p>断开或移除连接会删除此入口保存的目标凭据，不会删除远端工作区、会话或文件，也不会注销目标的其他浏览器登录。</p>
      </div>
      </>}
    </PanelRoot>
  }
  function Picker({ wide = true }: { wide?: boolean }) {
    const snapshot = useSyncExternalStore(connections.subscribe, connections.getSnapshot)
    const [error, setError] = useState('')
    const current = snapshot.destinations.find(d => snapshot.currentId ? d.id === snapshot.currentId : new URL(d.address).origin === location.origin)
    return <div className={css.picker} data-collaboration-picker>
      <select aria-label="切换开发机" value={current?.id ?? ''} onChange={e => {
        if (e.target.value === 'manage') { ui.openManager(); return }
        try { open(e.target.value); setError('') } catch (error) { setError(error instanceof Error ? error.message : '暂时无法切换。') }
      }}>
        {!current && <option value="">{wide ? '当前开发机' : '当前'}</option>}
        {snapshot.destinations.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        <option value="manage">配置开发机（插件）…</option>
      </select>
      {error && <p role="alert">{error}</p>}
    </div>
  }
  function Overlay() {
    const visible = useSyncExternalStore(subscribe, () => managing)
    const ref = useRef<HTMLDialogElement>(null)
    useEffect(() => { if (visible) ref.current?.showModal(); else ref.current?.close() }, [visible])
    return <dialog ref={ref} className={css.dialog} aria-label="管理开发机连接" onCancel={() => setManaging(false)} onClose={() => setManaging(false)}>
      <button className={css.close} aria-label="关闭连接管理" onClick={() => setManaging(false)}>×</button>
      {visible && <><PanelHeader title="开发机连接" moreLabel="更多" /><Manager /></>}
    </dialog>
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'collaboration-connections' }, Overlay))
  ctx.slots.inject('sidebar.session.action', () => ctx.slots.register({ name: 'sidebar.session.action', id: 'collaboration-selector', priority: -90 },
    ({ children, wide }: any) => <div className={css.top}><Picker wide={wide} /><div className={css.nativeActions}>{children}</div></div>))
  // Official viewers omit the New Session seat. Use the public brand-name seat
  // for their entry selector, retaining the native logo and the entire workspace list.
  if (participantView) ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', priority: -20 }, () => <Picker />))
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'collaboration-manage' },
    ({ wide, useRemoteAccess }: any) => {
      let hasBrand = false
      try { hasBrand = !!ctx.slots.spec('sidebar.brand.name') } catch {}
      return useRemoteAccess?.('session/create') === false && !(participantView && hasBrand) ? <Picker wide={wide} /> : null
    }))
  ctx.slots.inject('plugins.item', () => ctx.slots.register({ name: 'plugins.item', id: 'collaboration', order: 110, label: () => '开发机连接' },
    ({ view }: { view: 'summary' | 'page' }) => view === 'summary'
      ? <span>管理自己的开发机、接受协作邀请，在本地和共享会话之间切换。</span>
      : <Manager />))
}
