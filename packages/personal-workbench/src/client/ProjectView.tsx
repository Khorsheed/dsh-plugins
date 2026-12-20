import { useEffect, useState, type ReactNode } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ChatRuntime } from './Chat.tsx'
import type { Place } from './project.ts'
import css from './Panel.module.css'

interface Surface { reference: SessionReference, place: Place, signal: AbortSignal, revision: number }
let sequence = Date.now()

/** Reuse the plugin's real body, injection, locale and store under the background SessionProvider. */
export function ProjectContent({ surface, renderFactorySlot }: {
  surface: Surface
  renderFactorySlot(name: string, props: object): ReactNode
}) {
  const { signal, revision, place } = surface
  const tab = {
    id: 'desk-' + revision, kind: place.provider.kind, visible: true, signal,
    navigation: { address: place.project.id, params: place.params, revision },
  }
  return <>{renderFactorySlot(place.factory, { useTabInfo: () => ({ tab, sidebar: { expanded: true, fullscreen: true } }) })}</>
}

export function ProjectView({ place, retain, renderSlot, SessionProvider, t, back, ask, chat }: ChatRuntime &
  PropsLocale<'personalWorkbench'> & {
    place: Place
    retain(id: SessionId): SessionReference
    back(): void
    ask: (() => void) | undefined
    chat(): void
  }) {
  const [view, show] = useState<Surface | null>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let reference: SessionReference | undefined
    void (async () => {
      reference = retain(place.project.sessionId as SessionId)
      await reference.ready
      if (!signal.aborted) show({ place, reference, signal, revision: ++sequence })
    })().catch(() => { if (!signal.aborted) show(null) })
    return () => { controller.abort(); reference?.release() }
  }, [place, retain])
  return <section className={css.surface} data-workbench-project={place.provider.id} data-project-session={place.project.sessionId}>
    <header className={css.projectHead}>
      <button type="button" onClick={back}><span aria-hidden="true">‹ </span>{t('returnDesk')}</button>
      <strong title={place.project.title}>{place.provider.title()}</strong>
      {ask && <button type="button" onClick={ask}>{t('ask')}</button>}
      <button type="button" onClick={chat}>{t('projectChat')}</button>
    </header>
    {view === null ? <p role="alert">{t('unavailable')}</p> : view?.place !== place ?
      <p role="status">{t('opening')}</p> :
      <div className={css.panelBody}>
        <SessionProvider session={view.reference}>{renderSlot('personalWorkbench.project', { surface: view })}</SessionProvider>
      </div>}
  </section>
}
