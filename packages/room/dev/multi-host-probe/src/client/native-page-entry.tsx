import { installConnectionsAdapter } from './connections-adapter.ts'
import { installEntryAdapter } from './entry-adapter.ts'
import { createElement, useEffect, useState } from 'react'
import { installHostSelector, selectedSessionKey } from './host-selector.tsx'
import { installCatalogList } from './workspace-catalog.tsx'

/** Native-page launcher; switch mode additionally shadows the workspace slot. */
export function installNativePageEntry(ctx: any, config?: any) {
  const meta = (globalThis as any).__nativePageProbeMeta
  ;(globalThis as any).__nativePageProbe = { ctx, meta, opened: false }
  const destination = new URLSearchParams(location.hash.slice(1))
  let remembered: string | null = null
  if (meta?.selectorMode) { try { remembered = localStorage.getItem(selectedSessionKey) } catch {} }
  let id = (meta?.catalogMode && destination.get('session')) || remembered || meta?.sessionId || '11111111-1111-4111-8111-111111111111'
  const sessions = ctx.get('sessions')
  if (meta?.catalogMode && destination.has('create')) (globalThis as any).__nativePageProbe.opened = true
  const openWhenListed = () => {
    const list = sessions.list.getSnapshot()
    if (meta?.selectorMode && list.phase === 'ready' && !list.byId[id]) id = meta.sessionId
    if (!(globalThis as any).__nativePageProbe.opened && list.byId[id]) {
      ;(globalThis as any).__nativePageProbe.opened = true
      ctx.uiWorkspace.openSession(id)
    }
  }
  ctx.effect(() => sessions.list.subscribe(openWhenListed))
  openWhenListed()
  if (meta?.entryMode) { installEntryAdapter(ctx, meta); return }
  if (meta?.connectionsMode) { installConnectionsAdapter(ctx, meta); return }
  if (meta?.selectorMode) { installHostSelector(ctx, meta); return }
  if (meta?.catalogMode) { installCatalogList(ctx, meta); return }
  if (meta?.switchMode) { installSwitchList(ctx, meta); return }
  if (meta) return
  if (config.switchMode) {
    ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'native-switch' }, () => createElement('a', { href: '/native-switch/local/', style: { padding: 12 } }, '同窗口协作验证 →')))
    return
  }
  const cloud = config.hosts.find((host: any) => host.id === 'cloud')
  const actor = cloud.actors.find((actor: any) => actor.name === 'Bob')
  const href = `${cloud.origin}native-page-probe/?ticket=${encodeURIComponent(actor.token)}`
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'native-page-probe' }, () => createElement('a', {
    href, target: '_blank', rel: 'noopener noreferrer', 'data-native-page-entry': true,
    style: { padding: '8px 12px', color: 'var(--dsw-alias-label-primary)', fontSize: 13 },
  }, '打开云端会话（实验 Bob）')))
}


function installSwitchList(ctx: any, meta: any) {
  const actorFor = (host: string) => host === meta.host ? meta.actor : host === 'local' ? 'Alice' : 'Bob'
  const target = (host: string, actor = actorFor(host)) => meta.destinations.find((d: any) => d.host === host && d.actor === actor).href
  const inputState = () => {
    const scope = ctx.get('sessions')?.scope(meta.sessionId)
    return scope && ctx.get('conversation')?.input.for(scope).state.getSnapshot()
  }
  const blockingReason = () => {
    const state = inputState()
    if (state?.attachmentIds.length) return '有未发送的附件，请先发送或移除附件后再切换。'
    if (state && !['plain', 'claimed'].includes(state.phase)) return '消息正在提交，请等待提交结果后再切换。'
    return ''
  }
  ctx.effect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (blockingReason()) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  })
  function Catalog() {
    const [rows, setRows] = useState<any[]>(() => ['local', 'cloud'].map(host => ({ host, items: [], pending: true })))
    const [error, setError] = useState('')
    const navigate = (event: any, href: string) => {
      event.preventDefault()
      const reason = blockingReason()
      if (reason) { setError(reason); return }
      ;(globalThis as any).__nativePageClose()
      location.assign(href)
    }
    useEffect(() => {
      const abort = new AbortController()
      for (const host of ['local', 'cloud']) void (async () => {
        let row
        try {
          const response = await fetch(`/native-switch/${host}/api/session/list`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: `catalog-${host}`, method: 'session/list', payload: { args: { _request: {} } } }), signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]) })
          const result = (await response.json()).result
          if (!response.ok || !result.ok) throw Error('catalog unavailable')
          row = { host, items: result.value.items, error: '' }
        } catch { row = { host, items: [], error: '暂时无法读取该宿主' } }
        if (!abort.signal.aborted) setRows(current => current.map(group => group.host === host ? row : group))
      })()
      return () => abort.abort()
    }, [])
    return createElement('section', { style: { padding: 10, fontSize: 13 }, 'data-switch-list': true },
      createElement('div', { style: { marginBottom: 12 } }, '工作区 · 协作实验'),
      ...rows.map(group => createElement('div', { key: group.host, 'data-host-group': group.host },
        createElement('div', { style: { margin: '16px 0 8px', color: 'var(--dsw-alias-label-tertiary)' } }, `${group.host === 'local' ? '此设备' : '云端开发机'} · ${actorFor(group.host)}`),
        group.pending && createElement('div', { role: 'status' }, '正在读取…'),
        group.error && createElement('div', { role: 'status' }, group.error),
        ...group.items.map((item: any) => createElement('a', { key: item.sessionId, href: target(group.host), 'data-switch-host': group.host, onClick: (event: any) => navigate(event, target(group.host)), style: { display: 'block', padding: '9px 12px', borderRadius: 8, color: 'inherit', textDecoration: 'none', background: group.host === meta.host ? 'var(--dsw-alias-interactive-bg-hover)' : undefined } }, item.title ?? (group.host === 'local' ? '本地玩法讨论' : '云端游戏开发'))))) ,
      error && createElement('p', { role: 'alert' }, error),
      createElement('p', { style: { marginTop: 24, color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 } }, '实验实例：草稿按宿主与身份隔离；切换会重新加载。仅使用示例数据，正式认证和消息发送尚未接入。'),
      createElement('div', { style: { marginBottom: 10 } }, `当前：${meta.host} / ${meta.actor}`),
      meta.host === 'cloud' && createElement('a', { href: target('cloud', meta.actor === 'Bob' ? 'Alice' : 'Bob'), 'data-switch-actor': true, onClick: (event: any) => navigate(event, target('cloud', meta.actor === 'Bob' ? 'Alice' : 'Bob')) }, '切换实验成员'),
      createElement('button', { onClick: () => ctx.get('sidebarRight').openTab('game', { params: {} }), style: { margin: '0 8px 10px 0' } }, '打开游戏面板'),
      createElement('button', { onClick: () => { dispose(); (globalThis as any).__nativePageProbe.listRestored = true }, 'data-restore-list': true }, '恢复原生列表（本页）'))
  }
  let dispose = () => {}
  ctx.slots.inject('sidebar.workspaces', () => {
    dispose = ctx.slots.register({ name: 'sidebar.workspaces', priority: -10 }, Catalog)
    return () => dispose()
  })
}
