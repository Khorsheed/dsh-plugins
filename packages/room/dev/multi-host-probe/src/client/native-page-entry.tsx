import { createElement, useEffect, useState } from 'react'

/** Native-page launcher; switch mode additionally shadows the workspace slot. */
export function installNativePageEntry(ctx: any, config?: any) {
  const meta = (globalThis as any).__nativePageProbeMeta
  ;(globalThis as any).__nativePageProbe = { ctx, meta, opened: false }
  const id = meta?.sessionId ?? '11111111-1111-4111-8111-111111111111'
  const sessions = ctx.get('sessions')
  const openWhenListed = () => {
    if (!(globalThis as any).__nativePageProbe.opened && sessions.list.getSnapshot().byId[id]) {
      ;(globalThis as any).__nativePageProbe.opened = true
      ctx.uiWorkspace.openSession(id)
    }
  }
  ctx.effect(() => sessions.list.subscribe(openWhenListed))
  openWhenListed()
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
  function Catalog() {
    const [rows, setRows] = useState<any[]>([])
    const [error, setError] = useState('')
    useEffect(() => {
      const abort = new AbortController()
      Promise.all(['local', 'cloud'].map(async host => {
        const response = await fetch(`/native-switch/${host}/api/session/list`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: `catalog-${host}`, method: 'session/list', payload: { args: { _request: {} } } }), signal: abort.signal })
        const result = (await response.json()).result
        if (!response.ok || !result.ok) throw Error(JSON.stringify(result))
        return { host, items: result.value.items }
      })).then(setRows).catch(e => { if (!abort.signal.aborted) setError(String(e)) })
      return () => abort.abort()
    }, [])
    return createElement('section', { style: { padding: 10, fontSize: 13 }, 'data-switch-list': true },
      createElement('div', { style: { marginBottom: 12 } }, '工作区 · 协作实验'),
      ...rows.map(group => createElement('div', { key: group.host },
        createElement('div', { style: { margin: '16px 0 8px', color: 'var(--dsw-alias-label-tertiary)' } }, group.host === 'local' ? '此设备 · Alice' : '云端开发机 · Bob'),
        ...group.items.map((item: any) => createElement('a', { key: item.sessionId, href: `/native-switch/${group.host}/`, 'data-switch-host': group.host, onClick: (event: any) => { event.preventDefault(); (globalThis as any).__nativePageClose(); location.assign(`/native-switch/${group.host}/`) }, style: { display: 'block', padding: '9px 12px', borderRadius: 8, color: 'inherit', textDecoration: 'none', background: group.host === meta.host ? 'var(--dsw-alias-interactive-bg-hover)' : undefined } }, item.title ?? (group.host === 'local' ? '本地玩法讨论' : '云端游戏开发'))))) ,
      error && createElement('p', { role: 'alert' }, error),
      createElement('p', { style: { marginTop: 24, color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 } }, '实验限制：切换会重新加载；同 ID 会话的草稿会串到另一宿主。仅使用示例数据，消息发送尚未接入。'),
      createElement('button', { onClick: () => ctx.get('sidebarRight').openTab('game', { params: {} }), style: { margin: '0 8px 10px 0' } }, '打开游戏面板'),
      createElement('button', { onClick: () => { dispose(); (globalThis as any).__nativePageProbe.listRestored = true }, 'data-restore-list': true }, '恢复原生列表（本页）'))
  }
  let dispose = () => {}
  ctx.slots.inject('sidebar.workspaces', () => {
    dispose = ctx.slots.register({ name: 'sidebar.workspaces', priority: -10 }, Catalog)
    return () => dispose()
  })
}
