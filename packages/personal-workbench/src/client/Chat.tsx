import { useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { Assistant } from './assistant.ts'
import { PERSON_NAME } from '../personal.ts'
import type { Link, Mode } from './tasks.ts'
import { Latest, type Results } from './Result.tsx'
import { Assignment, Tasks } from './TaskPanel.tsx'
import css from './Panel.module.css'

export interface ChatRuntime {
  SessionProvider: ComponentType<{ session: SessionReference, children: ReactNode }>
  renderSlot(name: 'personalWorkbench.chat' | 'personalWorkbench.project', props: object): ReactNode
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

export interface Request { link?: Link, mode?: string | undefined }

type Props = PropsLocale<'personalWorkbench'> & ChatRuntime & {
  assistant: Assistant
  subscribe(listener: () => void): () => void
  results: Results
  request: Request
  dismiss(): void
}

export function Chat({ results, assistant, request, dismiss, t, subscribe, SessionProvider, renderSlot }: Props) {
  const [reference, set] = useState<SessionReference>()
  const [error, fail] = useState<'agentError' | 'multiple' | undefined>()
  const [quoteError, setQuoteError] = useState(false)
  const [attempt, retry] = useState(0)
  const [label, select] = useState(request.link?.label ?? request.mode)
  const [editor, edit] = useState<Link | Mode>()
  const [showTasks, toggle] = useState(false)
  const [submitted, sent] = useState(false)
  const tasks = assistant.tasks
  const canAssign = tasks.available()
  const current = useSyncExternalStore(subscribe, assistant.current)
  useEffect(() => {
    select(request.link?.label ?? request.mode)
    setQuoteError(false)
    toggle(false)
    sent(false)
    edit(undefined)
  }, [request])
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
  useEffect(() => {
    if (!valid || !request.link || !label) return
    const refresh = () => retry(n => n + 1)
    const stop = assistant.watchDraft(reference.sessionId, refresh)
    const unwatch = request.link.project.watchFocus?.(refresh)
    return () => { stop(); unwatch?.() }
  }, [assistant, reference, valid, request, label])
  const issue = error ?? (reference && !valid ? 'agentError' : undefined)
  useEffect(() => {
    const target = request.link ?? request.mode
    if (!target || !valid || !label) return
    const controller = new AbortController()
    setQuoteError(false)
    void assistant.quote(reference.sessionId, target, controller.signal).then(ok => {
      if (!controller.signal.aborted) setQuoteError(!ok)
    })
    return () => controller.abort()
  }, [request, reference, assistant, valid, label, attempt])
  return <aside className={css.chat} aria-label={PERSON_NAME} data-personal-agent="">
    <header className={css.chatHead}>
      <strong>{PERSON_NAME}</strong>
      {valid && canAssign && !editor && <button type="button" aria-pressed={showTasks} onClick={() => toggle(!showTasks)}>{t('tasks')}</button>}
      {valid && <button type="button" onClick={() => assistant.expand(reference.sessionId)}>{t('fullChat')}</button>}
      <button type="button" aria-label={t('closeChat')} onClick={dismiss}>×</button>
    </header>
    {issue ? <p className={css.chatState} role="alert">{t(issue)}</p> : !valid ?
      <p className={css.chatState} role="status">{t('opening')}</p> : <>
      {showTasks && <Tasks results={results} tasks={tasks} reference={reference} t={t} start={mode => { toggle(false); edit(mode) }} />}
      {editor && <Assignment tasks={tasks} reference={reference} link={editor} t={t}
        finish={ok => { edit(undefined); if (ok) { sent(true); if (request.link === editor) select(undefined) } }} />}
      {!editor && !showTasks && submitted && <small role="status" className={css.receipt}>{t('accepted')}</small>}
      {!editor && !showTasks && label && <div className={css.quote}>
        <span>{label}</span>
        <button type="button" onClick={() => retry(n => n + 1)}>{t('quote')}</button>
        {canAssign && request.link && <button type="button" onClick={() => edit(request.link)}>{t('assign')}</button>}

        {quoteError && <span role="alert">{t('draftError')}</span>}
      </div>}
      {canAssign && !editor && !showTasks && <Latest tasks={tasks} reference={reference} results={results} t={t} />}
      <div className={css.chatBody} hidden={showTasks || !!editor} data-sidebar-chat="">
        <SessionProvider session={reference}>{renderSlot('personalWorkbench.chat', {})}</SessionProvider>
      </div>
    </>}
  </aside>
}
