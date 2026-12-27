import { useEffect, useState, useSyncExternalStore } from 'react'
import css from './workspace-catalog.module.css'

const hosts = ['local', 'cloud']
const hostName = (host: string) => host === 'local' ? '此设备' : '云端开发机'
const titleOf = (row: any) => row.projections?.values?.title || row.title || (row.blank ? '新会话' : '未命名会话')
const blank = (host: string) => ({ host, items: [], workspaces: [], archivedSessionIds: [], pinnedSessionIds: [], pending: true, error: '' })

function Icon({ name }: { name: 'folder' | 'search' | 'plus' | 'refresh' }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    {name === 'folder' ? <path d="M3 7V5h6l2 2h10v13H3V7Zm0 3h18" /> : name === 'search' ? <><circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" /></> : name === 'plus' ? <path d="M12 5v14M5 12h14" /> : <path d="M20 8a8 8 0 1 0 0 8M20 3v5h-5" />}
  </svg>
}

/** Only the workspace seat is replaced; the native sidebar owns all other controls. */
export function installCatalogList(ctx: any, meta: any) {
  const sessions = ctx.get('sessions'), workspaces = ctx.get('workspaces')
  const initialCreate = new URLSearchParams(location.hash.slice(1)).get('create')
  const openWorkspace = async (workspaceId: string) => {
    await new Promise<void>((resolve, reject) => {
      let off = () => {}
      const timeout = setTimeout(() => { off(); reject(Error('工作区尚未连接，请稍后重试')) }, 15_000)
      const check = () => {
        if (workspaces.list.getSnapshot().phase !== 'ready' || sessions.list.getSnapshot().phase !== 'ready') return
        clearTimeout(timeout); off(); resolve()
      }
      const disposers = [workspaces.list.subscribe(check), sessions.list.subscribe(check)]
      off = () => disposers.forEach(dispose => dispose())
      check()
    })
    await ctx.uiWorkspace.openWorkspace(workspaceId)
  }
  const currentId = () => (Object.values(sessions.list.getSnapshot().byId) as any[]).find(s => s.retainedBy?.mainView > 0)?.id ?? meta.sessionId
  const input = () => {
    const scope = sessions.scope(currentId())
    return scope && ctx.get('conversation')?.input.for(scope).state.getSnapshot()
  }
  const blocked = () => input()?.attachmentIds.length ? '有未发送的附件，请先发送或移除后再切换宿主。'
    : input() && !['plain', 'claimed'].includes(input().phase) ? '消息正在提交，请等待结果后再切换宿主。' : ''
  ctx.effect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (blocked()) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  })
  const destination = (host: string, params: Record<string, string>) => {
    const actor = host === meta.host ? meta.actor : host === 'local' ? 'Alice' : 'Bob'
    const url = new URL(meta.destinations.find((d: any) => d.host === host && d.actor === actor).href)
    url.hash = new URLSearchParams(params).toString()
    return url.href
  }
  async function rpc(host: string, method: string, request: object, signal?: AbortSignal) {
    const response = await fetch(`/native-switch/${host}/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args: { request } } }), signal })
    const body = await response.json()
    if (!response.ok || !body.result?.ok) throw Error(body.result?.error?.message ?? '操作未完成，请重试')
    return body.result.value
  }
  async function search(host: string, query: string, signal: AbortSignal) {
    const response = await fetch(`/native-switch/${host}/stream`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal,
      body: JSON.stringify({ endpoint: 'session/searchStream', payload: { args: { request: { query, archived: 'include' } } } }),
    })
    if (!response.ok) throw Error('内容搜索暂时不可用')
    const items: any[] = []
    let completion: Record<string, unknown> = {}
    for (const line of (await response.text()).split('\n')) {
      if (!line.trim()) continue
      const frame = JSON.parse(line)
      if (frame.failure) throw Error(frame.failure.message ?? '内容搜索暂时不可用')
      if (frame.value?.type === 'matches') items.push(...frame.value.items)
      if (frame.value?.type === 'done') completion = frame.value
    }
    return { ...completion, items }
  }
  function Catalog({ wide }: any) {
    const [groups, setGroups] = useState<any[]>(() => hosts.map(blank))
    const [query, setQuery] = useState(''), [searchOpen, setSearchOpen] = useState(false)
    const [hits, setHits] = useState<Record<string, any>>({})
    const [archived, setArchived] = useState(false), [refresh, setRefresh] = useState(0)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const [rename, setRename] = useState<any>(null)
    const [expanded, setExpanded] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('probe.catalog.expanded') ?? '{}') } catch { return {} } })
    const localList = useSyncExternalStore(sessions.list.subscribe, sessions.list.getSnapshot)
    const activeId = (Object.values(localList.byId) as any[]).find(s => s.retainedBy?.mainView > 0)?.id
    useEffect(() => { if (activeId) history.replaceState(null, '', location.pathname + '#session=' + encodeURIComponent(activeId)) }, [activeId])
    useEffect(() => {
      let timer: ReturnType<typeof setTimeout>
      const update = () => { clearTimeout(timer); timer = setTimeout(() => setRefresh(n => n + 1), 180) }
      const off = [sessions.list.subscribe(update), workspaces.list.subscribe(update)]
      window.addEventListener('focus', update)
      return () => { off.forEach(dispose => dispose()); clearTimeout(timer); window.removeEventListener('focus', update) }
    }, [])
    useEffect(() => {
      const abort = new AbortController()
      for (const host of hosts) void (async () => {
        try {
          const response = await fetch(`/native-switch/${host}/catalog`, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]) })
          if (!response.ok) throw Error('目录暂时不可用')
          const catalog = await response.json()
          if (!abort.signal.aborted) setGroups(old => old.map(g => g.host === host ? { ...catalog, host, pending: false, error: '' } : g))
        } catch { if (!abort.signal.aborted) setGroups(old => old.map(g => g.host === host ? { ...blank(host), pending: false, error: '暂时无法读取，点击刷新重试' } : g)) }
      })()
      return () => abort.abort()
    }, [refresh])
    useEffect(() => {
      const abort = new AbortController()
      setHits({})
      if (!query.trim()) return () => abort.abort()
      const timer = setTimeout(() => {
        for (const host of hosts) void search(host, query.trim(), AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]))
          .then(value => { if (!abort.signal.aborted) setHits(old => ({ ...old, [host]: value })) })
          .catch(() => { if (!abort.signal.aborted) setHits(old => ({ ...old, [host]: { error: '内容搜索暂时不可用' } })) })
      }, 250)
      return () => { clearTimeout(timer); abort.abort() }
    }, [query, refresh])
    const change = async (action: () => Promise<any>) => {
      setBusy(true); setError('')
      try { await action(); setRefresh(n => n + 1) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
      finally { setBusy(false) }
    }
    const navigate = (host: string, params: Record<string, string>) => {
      setError('')
      if (host !== meta.host) {
        const reason = blocked(); if (reason) { setError(reason); return }
        ;(globalThis as any).__nativePageClose(); location.assign(destination(host, params)); return
      }
      if (params.session) ctx.uiWorkspace.openSession(params.session)
      if (params.create) void change(() => openWorkspace(params.create))
    }
    useEffect(() => {
      const request = initialCreate
      if (!request) return
      // Consume a one-shot navigation intent before any re-render or retry.
      history.replaceState(null, '', location.pathname)
      void change(async () => {
        await openWorkspace(request)
      })
    }, [])
    const toggle = (key: string) => setExpanded(old => {
      const next = { ...old, [key]: old[key] === false }
      localStorage.setItem('probe.catalog.expanded', JSON.stringify(next)); return next
    })
    const row = (group: any, item: any) => {
      const isArchived = group.archivedSessionIds.includes(item.sessionId)
      const pinned = group.pinnedSessionIds.includes(item.sessionId)
      const hit = hits[group.host]?.items?.find((hit: any) => hit.sessionId === item.sessionId)
      const snippet = hit?.match?.snippet ?? hit?.snippet
      return <div key={item.sessionId} className={css.session} data-catalog-session={item.sessionId} data-host={group.host} data-selected={group.host === meta.host && activeId === item.sessionId || undefined}>
        <button className={css.sessionOpen} disabled={isArchived} onClick={() => navigate(group.host, { session: item.sessionId })} title={titleOf(item)}>
          <span>{pinned ? '⌖ ' : ''}{titleOf(item)}</span><small>{new Date(item.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}</small>
          {snippet && <em>{snippet}</em>}
        </button>
        {group.host === meta.host && <details className={css.menu}><summary aria-label={'会话操作：' + titleOf(item)}>⋯</summary><div>
          <button disabled={busy} onClick={() => setRename({ sessionId: item.sessionId, title: titleOf(item) })}>重命名</button>
          {!isArchived && <button disabled={busy} onClick={() => void change(() => workspaces[pinned ? 'unpinSession' : 'pinSession'](item.sessionId))}>{pinned ? '取消置顶' : '置顶'}</button>}
          <button disabled={busy} onClick={() => void change(() => workspaces[isArchived ? 'unarchiveSession' : 'archiveSession'](item.sessionId))}>{isArchived ? '恢复会话' : '归档'}</button>
        </div></details>}
      </div>
    }
    if (wide === false) return null
    return <section className={css.catalog} data-catalog-list>
      <div className={css.heading}><span>工作区</span><button title="搜索会话" aria-label="搜索会话" onClick={() => setSearchOpen(v => !v)}><Icon name="search" /></button><button title="刷新工作区" aria-label="刷新工作区" onClick={() => setRefresh(n => n + 1)}><Icon name="refresh" /></button></div>
      {searchOpen && <input className={css.search} autoFocus type="search" placeholder="搜索标题或消息内容" aria-label="搜索标题或消息内容" value={query} onChange={e => setQuery(e.target.value)} />}
      <div className={css.filter}><span>当前：{hostName(meta.host)}</span><select aria-label="会话筛选" value={archived ? 'archived' : 'active'} onChange={e => setArchived(e.target.value === 'archived')}><option value="active">使用中</option><option value="archived">已归档</option></select></div>
      {error && <p role="alert" className={css.error}>{error}</p>}
      <div className={css.groups}>{groups.map(group => {
        const all = group.items.filter((item: any) => group.archivedSessionIds.includes(item.sessionId) === archived)
        const matching = (item: any) => !query.trim() || String(titleOf(item)).toLowerCase().includes(query.trim().toLowerCase()) || hits[group.host]?.items?.some((hit: any) => hit.sessionId === item.sessionId)
        const rows = all.filter(matching)
        const grouped = new Set(group.workspaces.flatMap((w: any) => w.sessionIds))
        const sections = [...group.workspaces, { workspaceId: 'ungrouped', title: '未分组', sessionIds: all.filter((item: any) => !grouped.has(item.sessionId)).map((item: any) => item.sessionId) }]
        return <div key={group.host} data-host-group={group.host}>
          <div className={css.host}><span>{hostName(group.host)}</span><small>{group.host === meta.host ? '当前' : group.host === 'cloud' ? 'Bob' : 'Alice'}</small></div>
          {group.pending && <p role="status">正在读取…</p>}{group.error && <p role="status" className={css.error}>{group.error}</p>}
          {query.trim() && <p className={css.hint}>{hits[group.host]?.error || (hits[group.host] ? hits[group.host].hasMore ? '内容结果较多，请缩小范围' : '标题与消息内容匹配' : '正在搜索消息内容…')}</p>}
          {sections.map((workspace: any) => {
            const items = workspace.sessionIds.map((id: string) => rows.find((item: any) => item.sessionId === id)).filter(Boolean)
              .sort((a: any, b: any) => Number(group.pinnedSessionIds.includes(b.sessionId)) - Number(group.pinnedSessionIds.includes(a.sessionId)))
            if (!items.length && (query.trim() || archived || workspace.workspaceId === 'ungrouped')) return null
            const key = group.host + '/' + workspace.workspaceId, open = expanded[key] !== false || !!query.trim()
            return <div key={workspace.workspaceId} data-workspace={workspace.title}>
              <div className={css.workspace}><button aria-expanded={open} onClick={() => toggle(key)}><Icon name="folder" /><span>{workspace.title}</span></button>
                {workspace.canCreate && !archived && <button title={`在${hostName(group.host)} / ${workspace.title}新建会话`} aria-label={`在${hostName(group.host)} / ${workspace.title}新建会话`} data-new-session={workspace.workspaceId} onClick={() => navigate(group.host, { create: workspace.workspaceId })}><Icon name="plus" /></button>}
                {!workspace.canCreate && workspace.workspaceId !== 'ungrouped' && <small>不可新建</small>}
              </div>
              {open && <div className={css.sessions}>{items.map((item: any) => row(group, item))}{!items.length && <p className={css.hint}>暂无会话</p>}</div>}
            </div>
          })}
          {!group.pending && !group.error && !rows.length && (query.trim() || archived) && <p className={css.hint}>没有匹配的会话</p>}
        </div>
      })}</div>
      {rename && <form className={css.rename} onSubmit={e => { e.preventDefault(); void change(async () => { await rpc(meta.host, 'session/rename', { sessionId: rename.sessionId, title: rename.title }); await sessions.refresh(); setRename(null) }) }}><label>会话名称<input aria-label="会话名称" autoFocus value={rename.title} onChange={e => setRename({ ...rename, title: e.target.value })} /></label><button disabled={busy}>保存</button><button type="button" onClick={() => setRename(null)}>取消</button></form>}
      <details className={css.lab}><summary>协作实验</summary><p>同机双宿主；跨宿主切换会重新加载。正式认证与成员发送尚未接入。</p><button data-restore-list onClick={() => dispose()}>恢复原生列表</button></details>
    </section>
  }
  let dispose = () => {}
  ctx.slots.inject('sidebar.workspaces', () => { dispose = ctx.slots.register({ name: 'sidebar.workspaces', priority: -10 }, Catalog); return () => dispose() })
}
