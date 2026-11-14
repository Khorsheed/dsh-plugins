/** Disposable lab adapter. No actor credentials enter the installable package. */
export function installConnectionsAdapter(ctx: any, meta: any): void {
  let installed: any, dispose: (() => void) | undefined
  const sync = () => {
    const ui = ctx.get('collaborationUi')
    if (ui === installed) return
    dispose?.(); installed = ui
    if (!ui) return
    const destinations = meta.destinations.map((d: any) => {
      const url = new URL(d.href); url.search = ''
      return { id: `${d.host}/${d.actor}`, name: `${d.host === 'local' ? '此设备' : '云端开发机'} · ${d.actor}`, address: url.href }
    })
    dispose = ui.registerAdapter({
      id: 'loopback-acceptance',
      description: '本机双宿主验证：示例成员仅用于此隔离实例，正式 Relay 登录尚未接入。',
      destinations,
      accepts: (d: any) => destinations.some((item: any) => item.id === d.id),
      check: async (d: any, signal: AbortSignal) => {
        const target = meta.destinations.find((item: any) => `${item.host}/${item.actor}` === d.id)
        const checkingActor = target.host === meta.host ? meta.actor : target.host === 'local' ? 'Alice' : 'Bob'
        if (target.actor !== checkingActor) return { state: 'unsupported', detail: '请切换至该身份后检查连接。' }
        const response = await fetch(`/native-switch/${target.host}/catalog`, { signal })
        return response.ok ? { state: 'ready', detail: '已通过隔离双宿主目录检查；正式授权仍待 Relay 验收。' } : { state: response.status === 401 || response.status === 403 ? 'sign-in-required' : 'unavailable' }
      },
      open: (d: any) => {
        const target = meta.destinations.find((item: any) => `${item.host}/${item.actor}` === d.id)
        ;(globalThis as any).__nativePageClose()
        location.assign(target.href)
      },
    })
  }
  ctx.on('internal/service', (name: string) => { if (name === 'collaborationUi') sync() })
  ctx.effect(() => { sync(); return () => dispose?.() })
}
