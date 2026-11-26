import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { MobileIcon } from './MobileIcon.tsx'
import type { MobileSessionAction } from './surface.ts'

export interface MobileSessionActionSource {
  readonly getActions: () => readonly MobileSessionAction[]
  readonly subscribe: (listener: () => void) => () => void
  readonly invoke: (action: MobileSessionAction) => void
}

const EMPTY_ACTIONS: readonly MobileSessionAction[] = []
const emptyActions = () => EMPTY_ACTIONS
const emptySubscribe = () => () => {}

function ActionIcon({ action }: { action: MobileSessionAction }) {
  const root = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const icon = action.button.querySelector('svg')?.cloneNode(true)
    root.current?.replaceChildren(...(icon ? [icon] : []))
  }, [action.button])
  return <span ref={root} data-mobile-session-action-icon aria-hidden="true"/>
}

export function MobileSessionActions({ surface, t }: { surface?: MobileSessionActionSource } & PropsLocale<'mobile'>) {
  const actions = useSyncExternalStore(surface?.subscribe ?? emptySubscribe, surface?.getActions ?? emptyActions)
  const dialog = useRef<HTMLDialogElement>(null), launcher = useRef<HTMLButtonElement>(null)
  const close = () => { dialog.current?.close(); launcher.current?.setAttribute('aria-expanded', 'false') }
  useLayoutEffect(() => { if (!actions.length) close() }, [actions.length])
  if (!actions.length) return null
  return <>
    <button ref={launcher} type="button" data-mobile-session-actions-open aria-label={t('sessionActions')} aria-haspopup="dialog" aria-expanded="false" onClick={() => { dialog.current?.showModal(); launcher.current?.setAttribute('aria-expanded', 'true') }}><MobileIcon name="more"/></button>
    <dialog ref={dialog} data-mobile-tools-dialog data-mobile-session-actions aria-label={t('sessionActions')} onClose={() => launcher.current?.setAttribute('aria-expanded', 'false')} onClick={event => { if (event.target === dialog.current) { const r = dialog.current.getBoundingClientRect(); if (event.clientY < r.top || event.clientX < r.left || event.clientX > r.right || event.clientY > r.bottom) close() } }}>
      <div data-mobile-tools-handle/>
      <header><strong>{t('sessionActions')}</strong><button type="button" aria-label={t('done')} onClick={close}><MobileIcon name="close"/></button></header>
      <div data-mobile-session-actions-list>
        {actions.map((action, index) => <button type="button" data-mobile-session-action key={`${index}:${action.label}`} disabled={action.disabled} aria-haspopup={action.menu ? 'menu' : undefined} onClick={() => { close(); surface?.invoke(action) }}>
          <ActionIcon action={action}/><span>{action.label}</span>{action.menu && <MobileIcon name="right" size={16}/>}
        </button>)}
      </div>
    </dialog>
  </>
}
