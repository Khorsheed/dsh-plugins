import { useEffect, useRef, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { Assignments, Link, Mode, Task } from './tasks.ts'
import { Door, type Results } from './Result.tsx'
import css from './Panel.module.css'

type Props = PropsLocale<'personalWorkbench'> & { tasks: Assignments, reference: SessionReference }

function nonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function Assignment({ t, tasks, reference, link, finish }: Props & { link: Link | Mode, finish(accepted: boolean): void }) {
  const [text, edit] = useState('')
  const [receipt, renew] = useState(nonce)
  const [busy, wait] = useState(false)
  const [error, fail] = useState<'invalid' | 'unknown'>()
  const controller = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => controller.current?.abort(), [])
  async function submit() {
    if (!text.trim() || busy) return
    const pending = controller.current = new AbortController()
    wait(true)
    fail(undefined)
    const status = await tasks.send(reference, link, t('heading'), text, receipt, pending.signal)
    if (pending.signal.aborted) return
    wait(false)
    if (status === 'accepted') finish(true)
    else fail(status)
  }
  return <form className={css.assignment} onSubmit={event => { event.preventDefault(); void submit() }}>
    <strong>{link.label}</strong>
    <span>{'title' in link ? t('target') + ' · ' + link.title : t('separate') + ' · ' + link.id}</span>
    <textarea rows={4} maxLength={4000} placeholder={t('taskHint')} aria-label={t('taskHint')} value={text}
      disabled={busy} onChange={event => { edit(event.target.value); renew(nonce()); fail(undefined) }}/>
    <small>{t('privacy')}</small>
    {error && <span role="alert">{t(error)}</span>}
    <div className={css.controls}>
      <button type="submit" className={css.primary} disabled={!text.trim() || busy}>{t('sendTask')}</button>
      <button type="button" disabled={busy} onClick={() => finish(false)}>{t('cancel')}</button>
    </div>
  </form>
}

function TaskDoor({ row, results, t }: PropsLocale<'personalWorkbench'> & { row: Task, results: Results }) {
  const [mounted, set] = useState(false)
  return mounted ? <Door task={row} results={results} t={t} fallback /> :
    <button type="button" onClick={() => set(true)}>{t('findResult')}</button>
}

export function Tasks({ t, tasks, reference, start, results }: Props & { results: Results, start(mode: Mode): void }) {
  const [items, set] = useState<readonly Task[] | null>()
  const [modes, configure] = useState<Mode[]>([])
  const [choice, select] = useState('')
  const chosen = modes.find(mode => mode.id === choice)
  useEffect(() => {
    let closed = false
    void tasks.modes().then(rows => { if (!closed) configure(rows) }).catch(() => {})
    return () => { closed = true }
  }, [tasks])
  const [revision, refresh] = useState(0)
  const [missing, warn] = useState(false)
  useEffect(() => {
    let closed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load() {
      try {
        const rows = await tasks.list(reference.sessionId)
        if (closed) return
        set(rows)
        if (rows.some(row => row.state === 'queued' || row.state === 'running' || row.state === 'asking')) {
          timer = setTimeout(load, 4000)
        }
      } catch { if (!closed) set(null) }
    }
    void load()
    return () => { closed = true; clearTimeout(timer) }
  }, [tasks, reference, revision])
  return <section className={css.assignments} aria-label={t('tasks')}>
    {!!modes.length && <div className={css.startTask}>
      <select className={css.sessions} aria-label={t('chooseMode')} value={choice} onChange={event => select(event.target.value)}>
        <option value="">{t('chooseMode')}</option>
        {modes.map(mode => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
      </select>
      <button type="button" disabled={!chosen} onClick={() => chosen && start(chosen)}>{t('newTask')}</button>
    </div>}
    <button type="button" onClick={() => { warn(false); refresh(n => n + 1) }}>{t('refreshTasks')}</button>
    {missing && <p role="alert">{t('unavailable')}</p>}
    {!items?.length && <p role="status">{t(items === undefined ? 'opening' : items === null ? 'taskError' : 'noTasks')}</p>}
    {items?.map(row => {
      const reply = row.messages.findLast(message => message.kind === 'reply' || message.kind === 'question')
      return <details key={row.id} className={css.task}>
        <summary>
          <strong>{row.target.title}</strong> · <span>{t(row.state === 'failed' ? 'taskFailed' : row.state)}</span>
          <small>{new Date(row.time).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</small>
          <div>{row.text}</div>
        </summary>
        <p>{row.text}</p>
        {reply && <p>{reply.text}</p>}
        {row.error && <p role="alert">{row.error}</p>}
        {!row.target.machine && row.state === 'replied' && <TaskDoor row={row} results={results} t={t} />}
        {!row.target.machine && <button type="button" onClick={() => warn(!tasks.open(row))}>{t('goTask')}</button>}
      </details>
    })}
  </section>
}
