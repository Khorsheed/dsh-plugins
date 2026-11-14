import { createElement } from 'react'

/** Only a public footer entry; the native workspace browser is never replaced. */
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
  if (meta) return
  const cloud = config.hosts.find((host: any) => host.id === 'cloud')
  const actor = cloud.actors.find((actor: any) => actor.name === 'Bob')
  const href = `${cloud.origin}native-page-probe/?ticket=${encodeURIComponent(actor.token)}`
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'native-page-probe' }, () => createElement('a', {
    href, target: '_blank', rel: 'noopener noreferrer', 'data-native-page-entry': true,
    style: { padding: '8px 12px', color: 'var(--dsw-alias-label-primary)', fontSize: 13 },
  }, '打开云端会话（实验 Bob）')))
}
