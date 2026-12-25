import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { Task } from './tasks.ts'
import type { Place } from './project.ts'
import type { Assignments } from './tasks.ts'
import css from './Panel.module.css'

export interface Results {
  resolve(task: Task, signal: AbortSignal): Promise<(Place & { label: string }) | undefined>
  open(place: Place): void
}

type Props = PropsLocale<'personalWorkbench'> & { results: Results }

export function Door({ task, results, t, fallback }: Props & { fallback?: boolean, task: Task }) {
  const [label, show] = useState('')
  const [busy, wait] = useState(false)
  const [gone, warn] = useState(false)
  const [signal, setSignal] = useState<AbortSignal>()
  useEffect(() => {
    show('')
    warn(false)
    wait(false)
    const ctrl = new AbortController()
    setSignal(ctrl.signal)
    void results.resolve(task, ctrl.signal).then(place => {
      if (!ctrl.signal.aborted) {
        if (place) show(place.project.title + ' · ' + place.label)
        else warn(true)
      }
    }).catch(() => { if (!ctrl.signal.aborted) warn(true) })
    return () => ctrl.abort()
  }, [results, task])
  if (!label || !signal) return fallback ? <small role="status">{t(gone ? 'unavailable' : 'opening')}</small> : null
  async function open(current: AbortSignal) {
    wait(true)
    const place = await results.resolve(task, current).catch(() => undefined)
    if (current.aborted) return
    wait(false)
    if (place) results.open(place)
    else warn(true)
  }
  return <div className={css.quote}>
    <span>{gone ? t('unavailable') : label}</span>
    <button type="button" disabled={busy} onClick={() => open(signal)}>{t('openResult')} →</button>
  </div>
}

/** React to the owner's Room journal only. A replay can restore a door but never navigate. */
export function Latest({ tasks, reference, ...props }: Props & { tasks: Assignments, reference: SessionReference }) {
  const [task, set] = useState<Task>()
  useEffect(() => {
    const source = reference.binding.eventSource
    let revision = 0
    function load() {
      const current = ++revision
      void tasks.list(reference.sessionId).then(rows => {
        if (current === revision) set(rows[0])
      }).catch(() => { if (current === revision) set(undefined) })
    }
    const stop = source.subscribe(() => {
      const change = source.getSnapshot().change
      if (change.kind === 'replace' || change.kind === 'append' && change.entries.some(item =>
        item.type === 'event' && /^(?:plugin:)?room\/help/u.test(item.event.type))) load()
    })
    load()
    return () => { revision++; stop() }
  }, [reference, tasks])
  if (!task) return null
  if (task.state === 'replied') return <Door task={task} {...props} />
  if (task.state === 'failed') return null
  return <div className={css.quote} role="status">
    <strong>{props.t(task.state)}</strong>
    <span>{task.text.slice(0, 60)}{task.text.length > 60 ? '…' : ''}</span>
  </div>
}
