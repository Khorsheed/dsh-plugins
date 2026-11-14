import { useState } from 'react'
import css from './host-selector.module.css'

export const selectedSessionKey = 'probe.native.selected-session'

/** Add only a destination picker; every workspace row and action remains host-owned. */
export function installHostSelector(ctx: any, meta: any) {
  const sessions = ctx.get('sessions')
  const currentId = () => (Object.values(sessions.list.getSnapshot().byId) as any[])
    .find(row => row.retainedBy?.mainView > 0)?.id
  const blocked = () => {
    const id = currentId(), scope = id && sessions.scope(id)
    const state = scope && ctx.get('conversation')?.input.for(scope).state.getSnapshot()
    if (state?.attachmentIds.length) return '有未发送的附件，请先发送或移除后再切换。'
    if (state && !['plain', 'claimed'].includes(state.phase)) return '消息正在提交，请等待结果后再切换。'
    return ''
  }
  ctx.effect(() => {
    const remember = () => {
      if (!(globalThis as any).__nativePageProbe.opened) return
      const id = currentId()
      if (!id) return
      try { localStorage.setItem(selectedSessionKey, id) } catch {}
      const url = new URL(location.href)
      url.hash = new URLSearchParams({ session: id }).toString()
      if (url.href !== location.href) history.replaceState(null, '', url)
    }
    const off = sessions.list.subscribe(remember)
    const guard = (event: BeforeUnloadEvent) => { if (blocked()) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', guard)
    return () => { off(); window.removeEventListener('beforeunload', guard) }
  })
  function Picker({ wide = true }: { wide?: boolean }) {
    const [error, setError] = useState('')
    return <div className={css.picker} data-host-selector data-wide={wide}>
      <select aria-label="当前工作环境" title="新会话和工作区操作均在当前环境中进行" value={`${meta.host}/${meta.actor}`}
        onChange={event => {
          const reason = blocked()
          if (reason) { setError(reason); return }
          const destination = meta.destinations.find((d: any) => `${d.host}/${d.actor}` === event.target.value)
          if (!destination) return
          ;(globalThis as any).__nativePageClose()
          location.assign(destination.href)
        }}>
        {meta.destinations.map((d: any) => <option key={`${d.host}/${d.actor}`} value={`${d.host}/${d.actor}`}>
          {wide ? `${d.host === 'local' ? '此设备' : '云端开发机'} · ${d.actor}` : d.host === 'local' ? '本地' : `云端 ${d.actor}`}
        </option>)}
      </select>
      {error && <p role="alert">{error}</p>}
    </div>
  }
  ctx.slots.inject('sidebar.session.action', () => ctx.slots.register({ name: 'sidebar.session.action', id: 'native-host-selector', priority: -100 },
    ({ wide, children }: any) => <div className={css.top} data-native-selector-shell><Picker wide={wide} /><div className={css.actions}>{children}</div></div>))
  // This public seat survives when the native New Session row is absent for a read-only Peer.
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'native-selector-lab' },
    ({ wide, useRemoteAccess }: any) => {
      const canCreate = useRemoteAccess('session/create')
      return <div className={css.footer}>
        {!canCreate && <Picker wide={wide} />}
        {wide && <details data-selector-lab><summary>验证说明</summary>
          <p>本机双宿主演示。切换会重新加载，工作区列表完全使用原生组件。</p>
          <p>已知缺口：父会话没有原生回合的 Room（包括只执行子成员）仍被宿主视为空白，会被列表隐藏或被新会话复用。</p>
          <button type="button" onClick={() => ctx.uiWorkspace.openSession(meta.sessionId)}>打开讨论 Room，复现新会话问题</button>
        </details>}
      </div>
    }))
}
