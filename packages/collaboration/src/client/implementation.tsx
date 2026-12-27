import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { IconEditOutlineRegular, IconLinkOutlineRegular, IconTrashOutlineRegular, IconLayersOutlineRegular, IconGlobeOutlineRegular, IconEllipsisOutlineRegular, IconPlusOutlineRegular, Button, Input, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import { PanelRoot, PanelHeader, UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { membershipPath, oncePath } from '../member-link.ts'
import { Connections, MACHINE_SETTINGS_HASH, type ConnectionAdapter, type ConnectionState } from './connections.ts'
import css from './style.module.css'
import { loadRegistry, loadView } from './registry-client.ts'
import { applyPeople } from './people-ui.tsx'
import { machineTasks, type TaskPeer } from './task-peers.ts'
import { MachineGrants } from './MachineGrants.tsx'
import { MachineAccess, MembershipPanel } from './members-ui.tsx'

export interface CollaborationUi {
  connections: Connections
  registerAdapter(adapter: ConnectionAdapter): () => void
  openHostSettings(): void
  openManager(): void
}

const labels: Record<ConnectionState, string> = { pending: '待宿主确认', saved: '已保存 · 尚未验证', checking: '正在检查…', ready: '已验证', authenticated: '认证已验证', 'sign-in-required': '需要授权', unavailable: '暂不可用', unsupported: '暂不支持此连接' }
export const inject = ['slots']

interface ConnectionAction { label: string; run: () => void; disabled?: boolean; danger?: boolean; icon?: ReactNode }

function MachineOptions({ name, actions }: { name: string; actions: ConnectionAction[] }) {
  const [expanded, setExpanded] = useState(false)
  if (!actions.length) return null
  const rows = actions.map(({ label, disabled, danger, icon }) => ({ id: label, label, icon, disabled: !!disabled, danger: !!danger }))
  const regular = rows.filter(row => !row.danger)
  const destructive = rows.filter(row => row.danger)
  const items = regular.length && destructive.length
    ? [...regular, { type: 'separator' as const, id: 'connection-actions-divider' }, ...destructive] : rows
  return <Menu open={expanded} align="end" listClassName={css.machineMenu} autoFocus items={items}
    onClose={() => setExpanded(false)} onSelect={label => { setExpanded(false); actions.find(action => action.label === label)?.run() }}
    anchor={<button type="button" className={css.moreButton} aria-label={name + '的更多操作'} title="更多操作"
      aria-haspopup="menu" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><IconEllipsisOutlineRegular size={18} /></button>} />
}

function RemoteMachineAccess({ connections, id, manage }: { connections: Connections; id: string; manage: () => void }) {
  const [enabled, setEnabled] = useState<boolean | null>()
  const [loading, setLoading] = useState(false)
  const controller = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => controller.current?.abort(), [])
  const check = async () => {
    controller.current = new AbortController()
    const { signal } = controller.current
    setLoading(true)
    const value = await connections.readAdmission(id, signal).catch(() => null)
    if (!signal.aborted) { setEnabled(value); setLoading(false) }
  }
  return <div className={css.accessRow}><span>协作者接入 <small>{enabled === undefined ? '' : enabled === null ? '状态未知' : enabled ? '已开启' : '已关闭'}</small></span>
    <span><button type="button" disabled={loading} onClick={() => void check()}>{loading ? '正在检查…' : '检查状态'}</button>
      <button type="button" onClick={manage}>前往管理</button></span></div>
}

/** Decorates public seats only; the original workspace browser remains intact. */
export function apply(ctx: any): void {
  // The official viewer receives owner bundles too; management is not a participant surface.
  if ((globalThis as any).__DSH_LIVESHARE_VIEWER__ && !(globalThis as any).__DSH_COLLABORATION_VIEW__) return
  applyPeople(ctx)
  let storage: Storage
  try { storage = localStorage } catch {
    storage = { getItem: () => null, setItem: () => { throw Error('浏览器无法保存连接，请检查存储权限。') } } as unknown as Storage
  }
  const connections = new Connections(storage)
  let managing = location.hash === MACHINE_SETTINGS_HASH && !(globalThis as any).__DSH_LIVESHARE_VIEWER__
  if (managing) history.replaceState(history.state, '', location.pathname + location.search)
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  const sharedIds: string[] = (globalThis as any).__DSH_COLLABORATION_MEMBER__?.sharedSessions ?? []
  type SharedSession = { id: string; title: string }
  let sharedRows: SharedSession[] = []
  if (sharedIds.length) ctx.inject(['uiWorkspace', 'sessions', 'workspaces'], (scope: any) => {
    let requested = (globalThis as any).__DSH_COLLABORATION_VIEW__?.guest && sharedIds.length === 1 ? sharedIds[0] : null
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
  const ui: CollaborationUi = { connections, registerAdapter: adapter => connections.registerAdapter(adapter), openHostSettings: () => setManaging(true), openManager: () => {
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
  const open = (id: string, settings = false) => {
    const reason = blocked()
    if (reason) throw Error(reason)
    connections.open(id, address => location.assign(address), settings)
  }
  ctx.effect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (blocked()) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  })

  const destinationTypes = { share: '共享会话', member: '共享开发机', bookmark: '共享入口' }

  function Manager() {
    const [section, setSection] = useState<'connections' | 'members' | 'received'>('connections')
    const status = useSyncExternalStore(subscribe, () => registryStatus)
    const snapshot = useSyncExternalStore(connections.subscribe, connections.getSnapshot)
    const [reverse, setReverse] = useState<TaskPeer[]>([])
    const [peerRevision, refreshPeers] = useState(0)
    useEffect(() => {
      if (status !== 'ready' || (!entryMode && !viewMode) || participantView) return
      const controller = new AbortController()
      const load = () => machineTasks<{ peers: TaskPeer[] }>({ method: 'peers' }, controller.signal).then(result => {
        if (!controller.signal.aborted) setReverse(result.peers)
      }, () => {})
      void load()
      window.addEventListener('focus', load)
      return () => { controller.abort(); window.removeEventListener('focus', load) }
    }, [status, peerRevision, section])
    const joining = section === 'received'
    const [notice, setNotice] = useState('')
    const current = snapshot.currentId ? snapshot.destinations.find(d => d.id === snapshot.currentId)
      : snapshot.destinations.find(d => !d.kind && d.address === location.origin + '/')
    const local = current ?? { id: 'current', name: '当前开发机', address: location.origin + '/' }
    const peersById = new Map(reverse.map(p => [p.id, p]))
    const reverseOnly = reverse.filter(p => !p.hidden && !snapshot.destinations.some(d => d.id === p.id))
    const refresh = () => refreshPeers(n => n + 1)
    const destinations = joining ? snapshot.destinations.filter(d => d.kind)
      : [local, ...(viewMode ? [] : snapshot.destinations.filter(d => !d.kind && d.id !== local.id)), ...reverseOnly.map(p => ({id: p.id, name: p.name, address: '', kind: undefined}))]
    const [name, setName] = useState(''), [address, setAddress] = useState(''), [error, setError] = useState('')
    let oneTime = true
    try { oneTime = oncePath.test(new URL(address).pathname) } catch { /* The invitation may still be incomplete. */ }
    const [editing, setEditing] = useState<string | null>(null), [rename, setRename] = useState('')
    const [removing, setRemoving] = useState<string | null>(null)
    const [adding, setAdding] = useState(false)
    const addButton = useRef<HTMLButtonElement>(null)
    const [saving, setSaving] = useState(false)
    const [authorizing, setAuthorizing] = useState<string | null>(null), [loginUrl, setLoginUrl] = useState('')
    const attempt = async (action: () => void | Promise<void>) => { try { await action(); setError('') } catch (error) { setError(error instanceof Error ? error.message : '操作失败，请重试。') } }
    const saveName = async (id: string) => {
      if (saving) return
      setSaving(true)
      try {
        if (reverseOnly.some(p => p.id === id)) { await machineTasks({ method: 'rename', id, alias: rename }); refresh() }
        else await connections.rename(id, rename)
        setEditing(null); setError('')
      }
      catch (error) { setError(error instanceof Error ? error.message : '保存名称失败，请重试。') }
      finally { setSaving(false) }
    }
    if (status === 'loading') return <PanelRoot><p role="status">正在读取入口配置…</p></PanelRoot>
    if (status === 'error') return <PanelRoot><p role="alert">{registryError} 请刷新后重试。</p></PanelRoot>
    const returnToEntry = <button type="button" onClick={() => { if (snapshot.entryId) open(snapshot.entryId) }}>返回入口管理连接</button>
    if (participantView) return <PanelRoot className={css.panel}><div className={css.content}>{returnToEntry}</div></PanelRoot>
    const setup = !viewMode && <section className={css.setup} aria-label={joining ? '接受邀请' : '添加开发机'}>
      <h3 className={css.sectionTitle}>{joining ? '添加收到的邀请' : '添加自己的开发机'}</h3>
      <form className={css.form} onSubmit={event => { event.preventDefault(); if (saving) return
        setSaving(true); setNotice('')
        void attempt(async () => {
          if (joining) { await connections.join(name, address); setNotice(oneTime ? '已加入，可从侧栏打开。' : '已加入，可从「收到的邀请」打开。') }
          else { await connections.add(name, address); setAdding(false); setNotice('已添加「' + name.trim() + '」。'); addButton.current?.focus() }
          setName(''); setAddress('')
        }).finally(() => setSaving(false))
       }}>
        <label>{joining ? '邀请链接' : '访问地址'}<input autoFocus={!joining} aria-label={joining ? '协作邀请链接' : '开发机访问地址'} value={address} onChange={e => setAddress(e.target.value)} placeholder="https://…" type="url" required /></label>
        <label>{joining ? (oneTime ? '你的名字' : '本地名称（可选）') : '开发机名称'}<input aria-label={joining ? '协作名称' : '开发机名称'} value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder={joining ? '例如：Bob' : '例如：云端游戏开发机'} required={!joining || oneTime} /></label>
        <p className={css.hint}>{joining ? '粘贴邀请链接，填写你在协作中使用的名字。' : entryMode ? '地址保存在此入口。首次连接自己的开发机时，还需在这里授权。' : '手动添加的地址保存在此浏览器。首次访问时，请在目标页面登录。'}</p>
        <div className={css.formActions}>{!joining && <button type="button" disabled={saving} onClick={() => { setAdding(false); setAddress(''); setName(''); setError(''); addButton.current?.focus() }}>取消</button>}<button className={css.submit} type="submit" disabled={saving}>{joining ? '加入' : '保存开发机'}</button></div>
      </form>
    </section>
    return <PanelRoot className={css.panel}>
      <div className={css.manager}>
        {viewMode && <div className={css.content}>{returnToEntry}</div>}
        <UnderlineTabs tabs={[...(connections.canJoin() ? [{ id: 'received' as const, label: '接受协作邀请' }] : []), { id: 'members', label: '邀请其他人' }, { id: 'connections', label: '我的开发机' }]}
          value={section} onChange={next => { setSection(next); setRemoving(null); setName(''); setAddress(''); setError(''); setNotice(''); setEditing(null); setAdding(false); setAuthorizing(null); setLoginUrl('') }} label="连接与共享" />
        {section === 'members' ? <MembershipPanel ctx={ctx} onOpenSettings={() => setSection('connections')} /> :
        <div className={`${css.content} ${css.dashboard} ${joining ? '' : css.fleet}`} data-collaboration-manager>
          <section className={css.directory} aria-label={joining ? '收到的邀请' : '开发机列表'}>
            <div className={css.listHeading}><h3 className={css.sectionTitle}>{joining ? '收到的邀请' : '开发机列表'} <span>{destinations.length}{joining ? '' : ' 台'}</span></h3>
              {!joining && !viewMode && <button ref={addButton} className={css.addButton} type="button" aria-expanded={adding} onClick={() => { setAdding(!adding); setName(''); setAddress(''); setError(''); setNotice('') }}><IconPlusOutlineRegular size={15} />添加开发机</button>}
            </div>
            {!joining && adding && <>{setup}{reverse.filter(p => p.hidden).map(p => <button key={p.id} type="button" onClick={() => void attempt(async () => { await machineTasks({ method: 'restore', id: p.id }); refresh() })}>恢复「{p.name}」入口</button>)}</>}
            {joining && !destinations.length && <p>加入后，可以从这里再次打开分享。</p>}
            <div className={css.list}>
              {destinations.map(destination => {
                const state = snapshot.statuses[destination.id]?.state ?? 'saved'
                const isCurrent = !joining && destination.id === local.id
                const peer = peersById.get(destination.id)
                const pairedOnly = !destination.address
                const machine = !joining && !isCurrent && !destination.kind
                const canEditConnection = !viewMode && (destination.id !== local.id || !!current)
                const membership = !!destination.address && membershipPath.test(new URL(destination.address).pathname)
                const type = isCurrent ? '当前开发机' : membership ? '已加入的分享' : destination.kind ? destinationTypes[destination.kind] : '远端开发机'
                const canRename = canEditConnection && (pairedOnly || connections.canRename(destination.id))
                const editLabel = isCurrent ? '修改本机名称' : '修改本机备注名'
                const startRename = () => { setRemoving(null); setEditing(destination.id); setRename(destination.name) }
                const openMachine = (settings = false) => attempt(async () => {
                  if (connections.canAuthorize(destination.id)) {
                    await connections.check(destination.id)
                    const checked = connections.getSnapshot().statuses[destination.id]
                    if (checked?.state === 'sign-in-required') { setAuthorizing(destination.id); setLoginUrl(''); return }
                    if (checked?.state !== 'authenticated') throw Error(checked?.detail ?? '暂时无法打开此开发机。')
                  }
                  open(destination.id, settings)
                })
                const remove = () => void attempt(async () => {
                  setSaving(true)
                  try {
                    if (pairedOnly) await machineTasks({ method: 'hide', id: destination.id })
                    else await connections.remove(destination.id)
                    setRemoving(null); refresh(); setNotice(membership ? '已退出协作。' : '已移除「' + destination.name + '」。')
                  } finally { setSaving(false) }
                })
                const secondary: ConnectionAction[] = []
                if (canEditConnection) {
                  if (machine && !pairedOnly) secondary.push({ label: '打开开发机', icon: <IconLinkOutlineRegular size={15} />, disabled: saving, run: () => void openMachine() })
                  if (pairedOnly) secondary.push({ label: '刷新任务状态', disabled: saving, run: refresh })
                  if (machine && !pairedOnly) secondary.push({ label: '同步任务状态', disabled: saving, run: () => void attempt(async () => {
                    setSaving(true)
                    try { await machineTasks({ method: 'sync', id: destination.id }); setNotice('已同步「' + destination.name + '」的任务状态。') }
                    finally { setSaving(false); refresh() }
                  }) })
                  if (joining && destination.kind !== 'bookmark') secondary.push({ label: '检查连接', disabled: saving || state === 'checking',
                    run: () => void attempt(() => connections.check(destination.id)) })
                  if (joining && canRename) secondary.push({ label: '重命名', disabled: saving, run: startRename })
                  if (pairedOnly || connections.canRemove(destination.id)) secondary.push({ label: membership ? '退出协作' : machine ? '从本机列表移除' : '移除连接',
                    icon: <IconTrashOutlineRegular size={15} />, disabled: saving, danger: true, run: machine ? () => setRemoving(destination.id) : remove })
                }
                const presence = peer?.online == null ? 'unknown' : peer.online ? 'online' : 'offline'
                return <section key={destination.id} className={css.destination} data-current={isCurrent} data-connection-id={destination.id}>
                  <div className={css.identity}>
                    <span className={css.initial} aria-hidden="true">{joining ? Array.from(destination.name)[0] : isCurrent ? <IconLayersOutlineRegular size={22} /> : <IconGlobeOutlineRegular size={22} />}</span>
                    <div className={css.connectionMeta}>
                      <span>{type}</span>{peer?.decision === 'pending' && <span className={css.pendingGrant}>待处理请求</span>}
                      {(joining || (!isCurrent && state !== 'saved')) && <span className={css.status} data-state={state} role="status">{destination.kind === 'bookmark' ? '已保存在本机' : labels[state]}</span>}
                    </div>
                    {editing === destination.id ? <form className={css.rename}
                      onSubmit={e => { e.preventDefault(); void saveName(destination.id) }}
                      onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing && !saving) { e.preventDefault(); e.stopPropagation(); setEditing(null) } }}>
                      <Input className={css.renameField!} autoFocus aria-label="连接新名称" value={rename} maxLength={80}
                        onFocus={e => e.target.select()} onChange={e => setRename(e.target.value)} required />
                      <span className={css.renameActions}>
                        <Button variant="outline" size="sm" type="submit" disabled={saving || !rename.trim()}>保存名称</Button>
                        <Button variant="ghost" size="sm" disabled={saving} onClick={() => setEditing(null)}>取消</Button>
                      </span>
                    </form> : !joining && canRename ? <button className={css.aliasName} title={editLabel} aria-label={editLabel + '：' + destination.name} onClick={startRename}>
                      <span>{destination.name}</span><IconEditOutlineRegular size={14} /></button> : <strong className={css.machineName}>{destination.name}</strong>}
                    <span className={css.address}>{joining ? destination.address : <>
                      {destination.address && <bdi>{new URL(destination.address).host}</bdi>}
                      {machine && <span className={css.presence} data-state={presence}>{presence === 'online' ? '近期已同步' : presence === 'offline' ? '同步失败' : '按需连接'}</span>}
                    </>}</span>
                  </div>
                  {canEditConnection && editing !== destination.id && <div className={css.actions}>
                    {joining && (destination.kind === 'bookmark' ? <a className={css.bookmarkOpen} href={destination.address} target="_blank" rel="noreferrer">打开分享</a> :
                      <button className={css.open} disabled={saving} onClick={() => void attempt(() => open(destination.id))}>{destination.kind === 'share' || membership ? '进入协作' : '打开开发机'}</button>)}
                    {joining ? secondary.map(action => <button key={action.label} disabled={action.disabled} onClick={action.run}>{action.label}</button>) : <MachineOptions name={destination.name} actions={secondary} />}
                  </div>}
                  {snapshot.statuses[destination.id]?.detail && <p>{snapshot.statuses[destination.id]?.detail}</p>}
                  {isCurrent ? <MachineAccess ctx={ctx} /> : !joining && !peer && !pairedOnly && <RemoteMachineAccess connections={connections} id={destination.id}
                    manage={() => void openMachine(true)} />}
                  {removing === destination.id && <div className={css.removePrompt}>
                    <strong>从本机列表移除「{destination.name}」？</strong>
                    <small>{!pairedOnly && '本机保存的 Web 登录凭据将清除。'}已有的 agent 授权继续有效。{!pairedOnly && peer?.backgroundTasks && '后台接收将关闭。'}</small>
                    <div className={css.formActions}><Button variant="ghost" size="sm" disabled={saving} onClick={() => setRemoving(null)}>取消</Button>
                      <Button variant="outline" size="sm" disabled={saving} onClick={remove}>移除</Button></div>
                  </div>}
                  {machine && peer && connections.taskWorkspaces && <MachineGrants peer={{ ...peer, name: destination.name }} workspaces={connections.taskWorkspaces} refresh={refresh} />}
                  {authorizing === destination.id && <form className={css.form} onSubmit={e => {
                    e.preventDefault()
                    if (saving) return
                    const submitted = loginUrl; setLoginUrl(''); setSaving(true)
                    void attempt(async () => { try { await connections.authorize(destination.id, submitted); setAuthorizing(null); refresh() } finally { setSaving(false) } })
                  }}>
                    <p>粘贴目标开发机的启动登录链接，以打开它的 Web 工作区。</p>
                    <label>目标启动登录链接<input autoFocus aria-label="目标启动登录链接" type="password" autoComplete="off" value={loginUrl} onChange={e => setLoginUrl(e.target.value)} maxLength={4096} required /></label>
                    <div className={css.formActions}><button type="button" disabled={saving} onClick={() => { setAuthorizing(null); setLoginUrl('') }}>取消</button>
                      <button type="submit" className={css.submit} disabled={saving}>登录开发机</button></div>
                  </form>}
                </section>
              })}
            </div>
          </section>
          {joining && setup}
          {notice && <p className={css.feedback} role="status">{notice}</p>}
          {error && <p className={css.feedback} role="alert">{error}</p>}
          {snapshot.descriptions.map(text => <p className={css.feedback} key={text} role="note">{text}</p>)}
        </div>}
      </div>
    </PanelRoot>
  }
  function Picker() {
    const snapshot = useSyncExternalStore(connections.subscribe, connections.getSnapshot)
    const [error, setError] = useState('')
    const current = snapshot.destinations.find(d => snapshot.currentId ? d.id === snapshot.currentId : new URL(d.address).origin === location.origin)
    const bookmarks = snapshot.destinations.filter(d => d.kind === 'bookmark' || membershipPath.test(new URL(d.address).pathname))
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
      {entryMode && !viewMode && bookmarks.length > 0 && <nav className={css.savedShares} aria-label="共享给我">
        {bookmarks.map(d => <a key={d.id} href={d.kind === 'bookmark' ? d.address : '/api/collaboration.open?id=' + encodeURIComponent(d.id)} target="_blank" rel="noreferrer"><strong>{d.name}</strong><small>来自 {new URL(d.address).host}</small></a>)}
      </nav>}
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
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config', id: 'collaboration', key: '@khorsheed/dsh-collaboration' },
    ({ view }: { view: 'summary' | 'page' }) => view === 'summary'
      ? <span>管理自己的开发机、接受协作邀请，在本地和共享会话之间切换。</span>
      : <Manager />))
}
