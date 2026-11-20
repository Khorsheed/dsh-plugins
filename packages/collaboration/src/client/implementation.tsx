import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { PanelRoot, PanelHeader, UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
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

const labels: Record<ConnectionState, string> = { pending: '待宿主确认', saved: '已保存 · 尚未验证', checking: '正在检查…', ready: '已验证', authenticated: '认证已验证', 'sign-in-required': '需要授权', unavailable: '暂不可用', unsupported: '暂不支持此连接' }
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
  const sharedIds: string[] = (globalThis as any).__DSH_COLLABORATION_MEMBER__?.sharedSessions ?? []
  type SharedSession = { id: string; title: string }
  let sharedRows: SharedSession[] = []
  if (sharedIds.length) ctx.inject(['uiWorkspace', 'sessions', 'workspaces'], (scope: any) => {
    let requested = (globalThis as any).__DSH_COLLABORATION_BROWSER__ ? new URLSearchParams(location.hash.slice(1)).get('shared-session') : null
    const refresh = () => {
      const sessions = scope.sessions.list.getSnapshot()
      sharedRows = sessions.phase === 'ready' && scope.workspaces.list.getSnapshot().phase === 'ready'
        ? sharedIds.filter(id => sessions.byId[id]).map(id => ({ id, title: sessions.byId[id].title || id })) : []
      if (requested && sharedRows.some(row => row.id === requested)) {
        const id = requested
        requested = null
        void scope.uiWorkspace.openSession(id)
      }
      for (const listener of listeners) listener()
    }
    scope.effect(() => {
      const stopSessions = scope.sessions.list.subscribe(refresh), stopWorkspaces = scope.workspaces.list.subscribe(refresh)
      refresh()
      return () => { stopSessions(); stopWorkspaces() }
    })
  })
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

  const destinationTypes = { share: '共享会话', member: '共享开发机', bookmark: '共享入口' }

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
    if ((globalThis as any).__DSH_COLLABORATION_BROWSER__) return <PanelRoot><p>当前账号 · {(globalThis as any).__DSH_COLLABORATION_MEMBER__?.actor?.displayName}</p><form method="post" action="/collaboration/login/logout"><button>退出协作账号</button></form></PanelRoot>
    return <PanelRoot className={css.panel}>
      <div className={css.manager}>
        <UnderlineTabs tabs={[{ id: 'connections', label: '开发机连接' }, { id: 'members', label: '成员与共享' }]}
          value={section} onChange={setSection} label="连接与共享" />
        {section === 'members' ? <MembershipPanel ctx={ctx} /> :
        <div className={`${css.content} ${css.dashboard}`} data-collaboration-manager>
          <section className={css.directory} aria-label="已保存的连接">
            <h3 className={css.sectionTitle}>已保存的连接 <span>{snapshot.destinations.length}</span></h3>
            {!snapshot.destinations.length && <p>添加开发机后，可以从这里打开它。本地工作区可以照常使用。</p>}
            <div className={css.list}>
              {snapshot.destinations.map(destination => {
                const state = snapshot.statuses[destination.id]?.state ?? 'saved'
                const type = destination.id === snapshot.entryId ? '当前入口' : destination.kind ? destinationTypes[destination.kind] : '开发机'
                return <section key={destination.id} className={css.destination} data-connection-id={destination.id}>
                  <div className={css.identity}>
                    <span className={css.initial} aria-hidden="true">{Array.from(destination.name)[0]}</span>
                    <div className={css.connectionMeta}>
                      <span>{type}</span>
                      <span className={css.status} data-state={state} role="status">{destination.kind === 'bookmark' ? '已保存在本机' : labels[state]}</span>
                    </div>
                    {editing === destination.id ? <form className={css.rename} onSubmit={e => { e.preventDefault(); void saveName(destination.id) }}>
                      <input aria-label="连接新名称" value={rename} maxLength={80} onChange={e => setRename(e.target.value)} required />
                      <button type="submit" disabled={saving}>保存名称</button><button type="button" disabled={saving} onClick={() => setEditing(null)}>取消</button>
                    </form> : <strong className={css.machineName}>{destination.name}</strong>}
                    <span className={css.address}>{destination.address}</span>
                  </div>
                  {snapshot.statuses[destination.id]?.detail && <p>{snapshot.statuses[destination.id]?.detail}</p>}
                  <div className={css.actions}>
                    {destination.kind === 'bookmark' ? <a className={css.bookmarkOpen} href={destination.address} target="_blank" rel="noreferrer">打开分享</a> : <button className={css.open} disabled={saving} onClick={() => attempt(() => open(destination.id))}>{destination.kind === 'share' ? '进入协作' : '打开开发机'}</button>}
                    {destination.kind !== 'bookmark' && <button disabled={saving || snapshot.statuses[destination.id]?.state === 'checking'} onClick={() => { void connections.check(destination.id).catch(() => setError('连接已移除。')) }}>检查连接</button>}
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
                </section>
              })}
            </div>
            {snapshot.destinations.some(d => connections.canRemove(d.id) || connections.canAuthorize(d.id)) &&
              <p className={css.hint}>断开授权会清除此入口保存的凭据，移除操作还会删除连接记录。目标上的文件和会话会保留。</p>}
          </section>
          <section className={css.setup} aria-label="接入方式">
            <h3 className={css.sectionTitle}>新建连接</h3>
            {connections.canJoin() && <div className={css.modes}>
              <button type="button" aria-pressed={!joining} onClick={() => { setJoining(false); setAddress(''); setError('') }}>添加自己的开发机</button>
              <button type="button" aria-pressed={joining} onClick={() => { setJoining(true); setAddress(''); setError('') }}>接受协作邀请</button>
            </div>}
            <form className={css.form} onSubmit={event => { event.preventDefault(); void attempt(async () => { if (joining) await connections.join(name, address); else await connections.add(name, address); setName(''); setAddress('') }) }}>
              <label>{joining ? '协作名称' : '开发机名称'}<input aria-label={joining ? '协作名称' : '开发机名称'} value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder={joining ? '例如：游戏项目组' : '例如：云端游戏开发机'} required /></label>
              <label>{joining ? '邀请链接' : '访问地址'}<input aria-label={joining ? '协作邀请链接' : '开发机访问地址'} value={address} onChange={e => setAddress(e.target.value)} placeholder="https://…" type="url" required /></label>
              <p className={css.hint}>{joining ? '粘贴协作者发来的邀请链接。' : entryMode ? '地址保存在此入口。首次连接自己的开发机时，还需在这里授权。' : '手动添加的地址保存在此浏览器。首次访问时，请在目标页面登录。'}</p>
              <button className={css.submit} type="submit">{joining ? '接受邀请' : '添加开发机'}</button>
            </form>
          </section>
          {error && <p className={css.feedback} role="alert">{error}</p>}
          {snapshot.descriptions.map(text => <p className={css.feedback} key={text} role="note">{text}</p>)}
        </div>}
      </div>
    </PanelRoot>
  }
  function SavedShares() {
    const snapshot = useSyncExternalStore(connections.subscribe, connections.getSnapshot)
    const [adding, setAdding] = useState(false), [name, setName] = useState(''), [link, setLink] = useState('')
    const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
    const submit = async () => {
      if (busy) return
      setBusy(true); setMessage('')
      try { await connections.bookmark(name, link); setAdding(false); setName(''); setLink(''); setMessage('已保存到侧栏。') }
      catch (e) { setMessage(e instanceof Error ? e.message : '保存失败。') }
      finally { setBusy(false) }
    }
    return <section aria-label="共享给我" className={css.savedShares}>
      <button type="button" aria-expanded={adding} onClick={() => { setAdding(!adding); setMessage('') }}>添加共享会话</button>
      {adding && <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <label>分享链接<input type="url" required autoFocus value={link} onChange={e => setLink(e.target.value)} /></label>
        <label>本地名称（可选）<input maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
        <button disabled={busy}>保存到侧栏</button>
      </form>}
      {message && <small role="status">{message}</small>}
      {snapshot.destinations.filter(d => d.kind === 'bookmark').map(d => <div className={css.bookmarkRow} key={d.id}>
        <a href={d.address} target="_blank" rel="noreferrer"><strong>{d.name}</strong><small>来自 {new URL(d.address).host}</small></a>
        <button aria-label={'移除共享入口 ' + d.name} title="移除本地入口" onClick={() => { void Promise.resolve(connections.remove(d.id)).then(() => setMessage('本地入口已移除。'), () => setMessage('移除失败，请重试。')) }}>×</button>
      </div>)}
    </section>
  }
  function Picker() {
    const snapshot = useSyncExternalStore(connections.subscribe, connections.getSnapshot)
    const [error, setError] = useState('')
    const current = snapshot.destinations.find(d => snapshot.currentId ? d.id === snapshot.currentId : new URL(d.address).origin === location.origin)
    const shared = useSyncExternalStore(subscribe, () => sharedRows)
    const openShared = (id: string) => {
      const navigation = ctx.get('uiWorkspace')
      if (navigation?.openSession) navigation.openSession(id)
      else setError('会话导航暂不可用。')
    }
    return <div className={css.picker} data-collaboration-picker>
      <select aria-label="切换开发机" value={current?.id ?? ''} onChange={e => {
        if (e.target.value === 'manage') { ui.openManager(); return }
        try { open(e.target.value); setError('') } catch (error) { setError(error instanceof Error ? error.message : '暂时无法切换。') }
      }}>
        {!current && <option value="">当前开发机</option>}
        {snapshot.destinations.filter(d => d.kind !== 'bookmark').map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        <option value="manage">配置开发机（插件）…</option>
      </select>
      {entryMode && !viewMode && snapshot.entryId && <SavedShares />}
      {shared.length === 1 && <button type="button" onClick={() => openShared(shared[0]!.id)}>打开共享会话</button>}
      {shared.length > 1 && <select aria-label="打开共享会话" value="" onChange={e => openShared(e.target.value)}>
        <option value="">打开共享会话…</option>
        {shared.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
      </select>}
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
    ({ children, wide }: any) => wide
      ? <div className={css.top}><Picker /><div className={css.nativeActions}>{children}</div></div>
      : children))
  // Official viewers omit the New Session seat. Use the public brand-name seat
  // for their entry selector, retaining the native logo and the entire workspace list.
  if (participantView) ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', priority: -20 }, () => <Picker />))
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'collaboration-manage' },
    ({ wide, useRemoteAccess }: any) => {
      let hasBrand = false
      try { hasBrand = !!ctx.slots.spec('sidebar.brand.name') } catch {}
      return wide && useRemoteAccess?.('session/create') === false && !(participantView && hasBrand) ? <Picker /> : null
    }))
  ctx.slots.inject('plugins.item', () => ctx.slots.register({ name: 'plugins.item', id: 'collaboration', order: 110, label: () => '开发机连接' },
    ({ view }: { view: 'summary' | 'page' }) => view === 'summary'
      ? <span>管理自己的开发机、接受协作邀请，在本地和共享会话之间切换。</span>
      : <Manager />))
}
