import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentScopeOverview, ExecutionFacts, MemberRun, RequestLink, RequestListItem, RunMessage } from '../types.ts'
import type { InspectorTabProps } from './contract.ts'
import { causeText, ExecutionNote } from './RoomRecords.tsx'
import css from './RunPicker.module.css'

type T = InspectorTabProps['t']
export interface RunGroup {
  run: MemberRun
  requests: RequestListItem[]
  fact: ExecutionFacts | undefined
}

/** Only the request rail is sliced. Comparison and deep links keep the scope-wide sequence. */
export function groupRuns(scope: AgentScopeOverview): RunGroup[] {
  const facts = new Map((scope.executions ?? (scope.execution ? [scope.execution] : [])).map(f => [f.executionId, f]))
  const requests = new Map(scope.requests.map(row => [row.seq, row]))
  const groups = (scope.runs ?? []).map(run => {
    const rows = run.requestSeqs.flatMap(seq => {
      const item = requests.get(seq)
      requests.delete(seq)
      return item ? [item] : []
    })
    return { run, requests: rows.sort((a, b) => a.startedAt - b.startedAt || a.seq - b.seq),
      fact: run.executionId ? facts.get(run.executionId) : undefined }
  })
  if (groups.length && requests.size) groups.push({ run: { id: '', messages: [], requestSeqs: [...requests.keys()] },
    requests: [...requests.values()], fact: undefined })
  return groups
}

function author(message: RunMessage, t: T): string {
  if (message.origin === 'human') return t('run.human')
  if (message.origin === 'restart') return t('exec.cause.restart')
  const name = message.sender
  if (!name) return t('run.unknown')
  return /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(name) ? name.slice(0, 8) + '…' : name
}

function range(rows: RequestListItem[], t: T): string {
  const start = rows[0]?.requestNumber
  if (start === undefined || !rows.every((r, i) => r.requestNumber === start + i)) return t('run.requests', { count: String(rows.length) })
  return rows.length === 1 ? '#' + start : '#' + start + '–' + (start + rows.length - 1)
}

export function RunPicker({ groups, index, selected, count, onPick, t }: {
  groups: RunGroup[]; index: number; selected: number | null; count: number
  onPick: (group: RunGroup, seq: number | undefined) => void; t: T
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(index)
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const choices = useMemo(() => groups.map((group, i) => {
    const { run, requests, fact } = group
    const sender = [...new Set(run.messages.map(m => author(m, t)))].join(' / ') || (fact ? causeText(fact, t) : t('run.unknown'))
    const text = run.messages.map(m => m.text).filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim()
    const label = run.id ? t('run.number', { n: String(i + 1) }) : t('run.unassigned')
    return { group, i, label, sender, text: text || (fact ? causeText(fact, t) : t('run.noText')), range: range(requests, t) }
  }), [groups, t])
  const query = search.trim().toLowerCase().replace(/^＃/, '#')
  const number = /^#\d+$/.test(query) ? Number(query.slice(1)) : undefined
  const matches = choices.filter(row => number !== undefined ? row.group.requests.some(r => r.requestNumber === number)
    : /^\d+$/.test(query) ? row.i + 1 === Number(query) : (row.text + ' ' + row.sender + ' ' + row.label).toLowerCase().includes(query))
  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  function pick(i: number) {
    const group = groups[i]
    if (!group) return
    const seq = number !== undefined && open ? group.requests.find(r => r.requestNumber === number)?.seq : undefined
    close()
    onPick(group, seq ?? group.requests.find(r => r.seq === selected)?.seq ?? group.requests[0]?.seq)
  }
  useLayoutEffect(() => {
    if (!open) return
    input.current?.focus({ preventScroll: true })
    const el = list.current
    const row = el?.children[active] as HTMLElement | undefined
    if (!el || !row) return
    el.scrollTop = row.offsetTop - (el.clientHeight - row.offsetHeight) / 2
  }, [open, active, search])
  useLayoutEffect(() => {
    const anchor = box.current, menu = popup.current
    if (!open || !anchor || !menu) return
    const position = () => {
      const parent = menu.offsetParent
      if (!parent) return
      const top = anchor.getBoundingClientRect().bottom - parent.getBoundingClientRect().top - 3
      menu.style.top = top + 'px'
      menu.style.maxHeight = Math.max(0, parent.clientHeight - top - 4) + 'px'
    }
    position()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(position)
    observer.observe(anchor)
    if (menu.offsetParent) observer.observe(menu.offsetParent)
    return () => observer.disconnect()
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  if (groups.length < 2) return null
  return <div className={css.picker} ref={box} onKeyDown={event => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close() }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) { setSearch(''); setActive(index); setOpen(true) }
      else setActive(i => Math.max(0, Math.min(matches.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1))))
    }
    if (event.key === 'Enter' && event.target === input.current) {
      event.preventDefault()
      if (matches[active]) pick(matches[active].i)
    }
  }}>
    <div className={css.counts}><span>{t('run.count', { count: String(groups.filter(g => g.run.id).length) })}</span><span>{t('run.requests', { count: String(count) })}</span></div>
    <div className={css.step}>
      <button type="button" aria-label={t('run.prev')} disabled={index === 0} onClick={() => pick(index - 1)}>‹</button>
      <button type="button" className={css.current} ref={trigger} aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? id : undefined}
        onClick={() => { setSearch(''); setActive(index); setOpen(!open) }}>{choices[index]?.label}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" stroke="currentColor" fill="none" strokeWidth="1.5" /></svg>
      </button>
      <button type="button" aria-label={t('run.next')} disabled={index === groups.length - 1} onClick={() => pick(index + 1)}>›</button>
    </div>
    {/* Mark the whole popup as a control so the sidebar's pointerdown capture
        doesn't focus the pane and dismiss the list before click. */}
    {open && <div ref={popup} className={css.popup} tabIndex={-1}>
      <input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-label={t('run.search')} placeholder={t('run.search')}
        aria-autocomplete="list" autoComplete="off" aria-activedescendant={matches[active] ? id + '-' + active : undefined} value={search}
        onChange={e => { setSearch(e.target.value); setActive(e.target.value.trim() ? 0 : index) }} />
      <div id={id} ref={list} className={css.options} role="listbox" aria-label={t('run.list')}>
        {matches.map((row, j) => <div key={row.i} role="option" id={id + '-' + j} aria-selected={row.i === index}
          data-active={j === active} className={css.option} title={row.label + ' · ' + row.sender + ' · ' + row.text}
          onMouseDown={e => e.preventDefault()} onClick={() => pick(row.i)}>
          <div><span className={css.ordinal}>{row.group.run.id ? String(row.i + 1).padStart(2, '0') : '—'}</span>
            <span className={css.ellipsis}>{row.text}</span>{index === row.i && <span aria-hidden="true">✓</span>}</div>
          <div className={css.meta}><span className={css.ellipsis}>{row.sender}</span><span>{row.range}</span></div>
        </div>)}
      </div>
      {!matches.length && <div className={css.noMatch} role="status">{t('run.empty')}</div>}
    </div>}
  </div>
}

/** Legacy overviews have facts but no membership. Keep them inspectable without assigning by index. */
export function LegacyFacts({ scope, t }: { scope: AgentScopeOverview; t: T }): ReactNode {
  if (scope.execution) return <ExecutionNote execution={scope.execution} t={t} />
  if (!scope.executions?.length) return null
  return <details className={css.legacy}><summary>{t('run.count', { count: String(scope.executions.length) })} · {t('run.noMapping')}</summary>
    {scope.executions.map(e => <ExecutionNote key={e.executionId} execution={e} t={t} />)}
  </details>
}

export function RunOrigin({ group, scope, scopes, turnSeq, onOpen, t }: {
  group: RunGroup; scope: AgentScopeOverview; scopes: readonly AgentScopeOverview[]; turnSeq: number
  onOpen?: ((link: RequestLink) => void) | undefined; t: T
}): ReactNode {
  const { run, fact, requests } = group
  const [expanded, setExpanded] = useState(true)
  const [full, setFull] = useState(false)
  const long = run.messages.length > 1 || run.messages.some(m => (m.text?.length ?? 0) > 120 || m.text?.includes('\n'))
  const entries = (expanded && full ? run.messages : run.messages.slice(0, 1)).map((m, i) => {
    const holder = m.sourceRunId ? scopes.find(candidate => candidate.runs?.some(r => r.id === m.sourceRunId)) : undefined
    const parent = holder?.runs?.find(r => r.id === m.sourceRunId)
    const seq = parent?.requestSeqs[0]
    const name = author(m, t)
    const jump = holder && seq !== undefined && onOpen
    return <div key={i} className={css.entry}>
      <div className={css.source}>
        {jump ? <button type="button" title={t('run.source')} onClick={() => onOpen({ turnSeq, scopeId: holder.scopeId, seq })}>{name} ↗</button>
          : <span title={m.sender}>{name}</span>}
        <span>→</span><b>{scope.label ?? scope.scopeId}</b>
        <span>{m.origin === 'report' ? t('run.report') : m.origin === 'coordinator' ? t('run.delegate')
          : m.origin === 'member' || m.origin === 'relay' ? t('run.message') : ''}</span>
      </div>
      {expanded && <>
        <div className={css.query} data-preview={long && !full}>{m.text || t('run.noText')}</div>
        {parent && parent.messages.length > 0 && <details><summary>{t('run.upstream')}</summary>
          {parent.messages.map((up, j) => <div className={css.query} key={j}>{author(up, t)} → {name} · {up.text || t('run.noText')}</div>)}
        </details>}
      </>}
    </div>
  })
  return <section className={css.origin} aria-label={t('run.origin')}>
    <div className={css.originHead}><strong>{run.id ? t('run.origin') : t('run.unassigned')}</strong>
      <span>{range(requests, t)}</span>
      {run.startedAt !== undefined && <time>{new Date(run.startedAt).toLocaleTimeString(undefined, { hour12: false })}</time>}
      {entries.length > 0 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? t('run.less') : t('run.more')}</button>}
    </div>
    {entries}
    {expanded && long && <button className={css.expand} type="button" aria-expanded={full} onClick={() => setFull(!full)}>
      {full ? t('run.lessText') : run.messages.length > 1 ? t('run.allMessages', { count: String(run.messages.length) }) : t('run.moreText')}
    </button>}
    {fact && <ExecutionNote execution={fact} hideCause={entries.length > 0 && (fact.cause === 'member' || fact.cause === 'human' || fact.cause === 'execution')} t={t} />}
  </section>
}
