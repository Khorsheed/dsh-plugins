/** Development-only controls. No business surface, binding mutation or LLM call. */
import { createElement as h, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace', 'sessions']
type Place = {
  title: string
  kind: 'library' | 'game'
  sessionId: string
  params: { projectId: string; resourceId?: string; quizId?: string; view: 'quiz' | 'play' }
}
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

export function apply(ctx: any) {
  const panel = ctx.sidebarRight
  const places: Place[] = JSON.parse(sessionStorage.getItem('m0.places') || '[]')
  if (!places.length) return
  let generation = 0
  // Only undo fullscreen that this experiment requested, on its original session.
  let expandedByLab: string | undefined
  function expand() {
    const id = panel.mounted.getSnapshot()
    if (id && panel.isExpanded() && !panel.isFullscreen()) {
      panel.enterFullscreen()
      expandedByLab = id
    }
  }
  function restore() {
    if (expandedByLab && expandedByLab === panel.mounted.getSnapshot()) panel.exitFullscreen()
    expandedByLab = undefined
  }

  function Toolbar() {
    const [status, set] = useState('M0')
    const [enabled, enable] = useState(true)
    useEffect(() => () => { generation++ }, [])
    async function go(place: Place) {
      const mine = ++generation
      const { sessionId, params, kind, title } = place
      set('检查 ' + title)
      try {
        const deadline = performance.now() + 8000
        while (!panel.mounted.getSnapshot() || !ctx.sessions.list.getSnapshot().byId[sessionId]) {
          if (performance.now() > deadline) return set('会话不可用')
          await frame()
          if (mine !== generation) return
        }
        const result = kind === 'game'
          ? await ctx.get('remote.game').state(sessionId)
          : await ctx.get('remote.library').boundTarget(sessionId)
        if (mine !== generation) return
        const valid = result.ok && (kind === 'game'
          ? result.value.bound?.id === params.projectId
          : result.value?.projectId === params.projectId && result.value?.resourceId === params.resourceId)
        if (!valid) return set('绑定已变，请重新选择')
        const fullscreen = expandedByLab === panel.mounted.getSnapshot() && panel.isFullscreen()
        restore()
        if (panel.mounted.getSnapshot() !== sessionId) ctx.uiWorkspace.openSession(sessionId)
        do {
          await frame()
          if (mine !== generation) return
          if (panel.mounted.getSnapshot() === sessionId && ctx.sidebarRightTabs.get(kind)) {
            panel.openTab(kind, { params })
            if (panel.active()?.kind === kind) {
              if (fullscreen) expand()
              return set(title)
            }
            break
          }
        } while (performance.now() < deadline)
        set('目标面板未就绪')
      } catch (error) {
        if (mine === generation) set(String(error))
      }
    }
    if (!enabled) return null
    const button = (label: string, onClick: () => void) => h('button', {
      key: label, onClick, type: 'button', style: { cursor: 'pointer', color: 'inherit', padding: '4px' },
    }, label)
    return createPortal(h('div', { 'data-m0': status, style: {
      position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: '2px',
      zIndex: 99999, pointerEvents: 'auto', background: '#192b44', color: 'white',
      fontSize: '12px', borderRadius: '8px', padding: '2px', maxWidth: '98vw', width: 'max-content', textAlign: 'center',
    } },
    places.map(place => button(place.title, () => void go(place))),
    button('全屏', expand),
    button('并排', restore),
    button('退出', () => { generation++; restore(); enable(false) }),
    h('span', { role: 'status' }, status)), document.body)
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'workbench-m0' }, Toolbar))
}
