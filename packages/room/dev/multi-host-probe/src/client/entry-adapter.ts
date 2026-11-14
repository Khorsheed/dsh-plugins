/** All entry metadata is fetched from the one entry host, even on a target page. */
export function installEntryAdapter(ctx: any, meta: any) {
  let installed: any, dispose: (() => void) | undefined
  const sync = () => {
    const ui = ctx.get('collaborationUi')
    if (ui === installed) return
    dispose?.(); installed = ui
    if (!ui) return
    dispose = ui.registerAdapter({
      id: 'entry-acceptance',
      description: '统一入口验证：名称由入口统一保存。切换会重新加载原生页面；正式认证尚未接入。',
      destinations: meta.entryDestinations.map((d: any) => ({ id: d.id, name: d.name, address: d.address })),
      accepts: (d: any) => meta.entryDestinations.some((x: any) => x.id === d.id),
      rename: async (d: any, name: string) => {
        const response = await fetch(meta.prefix + '/control/registry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: d.id, name }) })
        if (!response.ok) throw Error('入口未能保存名称，请重试。')
      },
      check: async (_d: any, signal: AbortSignal) => {
        const response = await fetch(meta.prefix + '/control/registry', { signal })
        return { state: 'unsupported', detail: response.ok ? '已连接统一入口；目标认证仍由实验身份提供。' : '入口暂不可用。' }
      },
      open: (d: any) => {
        const target = meta.entryDestinations.find((x: any) => x.id === d.id)
        ;(globalThis as any).__nativePageClose()
        location.assign(target.href)
      },
    })
  }
  ctx.on('internal/service', (name: string) => { if (name === 'collaborationUi') sync() })
  ctx.effect(() => { sync(); return () => dispose?.() })
}
