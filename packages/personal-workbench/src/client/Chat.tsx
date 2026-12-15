import { useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { Assistant } from './assistant.ts'
import { PERSON_NAME } from '../personal.ts'
import css from './Panel.module.css'

export interface ChatRuntime {
  SessionProvider: ComponentType<{ session: SessionReference, children: ReactNode }>
  renderSlot(name: 'personalWorkbench.chat', props: object): ReactNode
}

function ChatViews({ renderSlot }: { renderSlot(name: string, props: object): ReactNode }) {
  return <>{renderSlot('conversation.session', { view: 'chat' })}</>
}

/** Embed the native transcript and composer without the blank workspace/preset chooser. */
export function ChatContent({ renderFactorySlot }: {
  renderFactorySlot(name: string, props: object, slots: object): ReactNode
}) {
  return <>{renderFactorySlot('conversation.content', {
    variant: 'embedded', phase: 'active', hero: false, onWorkspaceSelected: async () => {},
  }, { slots: { views: ChatViews } })}</>
}

export interface Request { label?: string }

type Props = PropsLocale<'personalWorkbench'> & ChatRuntime & {
  assistant: Assistant
  subscribe(listener: () => void): () => void
  request: Request
  dismiss(): void
}

export function Chat({ assistant, request, dismiss, t, subscribe, SessionProvider, renderSlot }: Props) {
  const [reference, set] = useState<SessionReference>()
  const [error, fail] = useState<'agentError' | 'multiple' | undefined>()
  const [quoteError, setQuoteError] = useState(false)
  const [label, select] = useState(request.label)
  const current = useSyncExternalStore(subscribe, assistant.current)
  useEffect(() => { select(request.label); setQuoteError(false) }, [request])
  useEffect(() => {
    let closed = false
    let held: SessionReference | undefined
    void assistant.connect().then(async id => {
      if (closed) return
      held = assistant.retain(id)
      await held.ready
      if (!closed) set(held)
    }).catch(reason => {
      held?.release()
      held = undefined
      if (!closed) fail(reason instanceof Error && reason.message === 'ambiguous' ? 'multiple' : 'agentError')
    })
    return () => { closed = true; held?.release(); held = undefined }
  }, [assistant])
  const valid = reference && current === reference.sessionId
  const issue = error ?? (reference && !valid ? 'agentError' : undefined)
  function quote(id: SessionId) {
    if (!label) return
    const ok = assistant.quote(id, t('projectLabel') + ' ' + JSON.stringify(label))
    setQuoteError(!ok)
    if (ok) select(undefined)
  }
  return <aside className={css.chat} aria-label={PERSON_NAME} data-personal-agent="">
    <header className={css.chatHead}>
      <strong>{PERSON_NAME}</strong>
      {valid && <button type="button" onClick={() => assistant.expand(reference.sessionId)}>{t('fullChat')}</button>}
      <button type="button" aria-label={t('closeChat')} onClick={dismiss}>×</button>
    </header>
    {issue ? <p className={css.chatState} role="alert">{t(issue)}</p> : !valid ?
      <p className={css.chatState} role="status">{t('opening')}</p> : <>
      {label && <div className={css.quote}>
        <span>{label}</span>
        <button type="button" onClick={() => quote(reference.sessionId)}>{t('quote')}</button>
        <button type="button" aria-label={t('removeQuote')} onClick={() => select(undefined)}>×</button>
        {quoteError && <span role="alert">{t('draftError')}</span>}
      </div>}
      <div className={css.chatBody} data-sidebar-chat="">
        <SessionProvider session={reference}>{renderSlot('personalWorkbench.chat', {})}</SessionProvider>
      </div>
    </>}
  </aside>
}
