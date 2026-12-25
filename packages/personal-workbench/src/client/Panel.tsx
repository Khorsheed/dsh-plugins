import { useMemo, useEffect, useState, useRef, useSyncExternalStore } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import type { Project, Registry, Workbench, Destination } from './registry.ts'
import type { Navigation } from './navigation.ts'
import { groupProjects, preferred, projectKey, readShortcut, rememberProject, rememberSession } from './projects.ts'
import type { Assistant } from './assistant.ts'
import { Chat, type ChatRuntime, type Request } from './Chat.tsx'
import { resolveDelivery } from './results.ts'
import type { Results } from './Result.tsx'
import { ProjectView } from './ProjectView.tsx'
import { resolveProject, type Place, type Background } from './project.ts'
import { linkFor } from './context.ts'
import type { Link } from './tasks.ts'
import { PERSON_NAME } from '../personal.ts'
import css from './Panel.module.css'

export interface Face {
  assistant: Assistant | undefined
  background: Background
  retain: Assistant['retain']
  registry: Registry
  navigation: Navigation
  failure(): boolean
  dismiss(): void
  subscribe(listener: () => void): () => void
  catalog(): string
  previous(): string | undefined
  sessionTitle(id: string): string
  back(): void
}
type Props = Face & ChatRuntime & PropsLocale<'personalWorkbench'>

export function Mark({ size = 18 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
    <rect x="3" y="3" width="7" height="10" rx="2"/><rect x="14" y="3" width="7" height="6" rx="2"/>
    <rect x="3" y="17" width="7" height="4" rx="2"/><rect x="14" y="13" width="7" height="8" rx="2"/>
  </svg>
}

function Arrow() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10h14m-6-6 6 6-6 6"/></svg>
}

function ChatIcon() {
  return <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4zM8 9h8M8 13h5"/>
  </svg>
}

/** Load each provider once for both the shortcut and the project grid. */
function useProjects(entries: readonly Workbench[], ids: string, revision: number, active: string) {
  type Result = Map<Workbench, readonly Project[] | null>
  const [results, set] = useState<Result>(() => new Map())
  useEffect(() => { set(new Map()) }, [entries, ids, revision])
  useEffect(() => {
    if (active) set(previous => new Map([...previous].filter(([entry]) => entry.id === active)))
    if (!ids) return
    const controller = new AbortController()
    const { signal } = controller
    const available: string[] = JSON.parse(ids)
    const known = new Set(available)
    for (const entry of entries) {
      if (entry.launch || (entry.pageSize && !active) || (active && active !== entry.id)) continue
      void Promise.resolve().then(() => entry.list(available, signal))
        .then(rows => rows.filter(row => (known.has(row.sessionId) || (!row.sessionId && entry.factory && entry.preset && row.objectId)) && row.actions.length))
        .catch(() => null)
        .then(rows => {
          if (!signal.aborted) set(previous => new Map(previous).set(entry, rows))
        })
    }
    return () => controller.abort()
  }, [entries, ids, revision, active])
  return results
}

export function Panel(props: Props) {
  const { t, registry, navigation, subscribe, catalog, sessionTitle, back, dismiss } = props
  const entries = useSyncExternalStore(registry.subscribe, registry.snapshot)
  const ids = useSyncExternalStore(subscribe, catalog)
  const [revision, reload] = useState(0)
  const [mode, selectMode] = useState('')
  const active = entries.some(item => item.id === mode) ? mode : ''
  const [query, search] = useState('')
  const [place, display] = useState<Place>()
  const flight = useRef<AbortController | undefined>(undefined)
  function cancel() {
    flight.current?.abort()
    navigation.cancel()
  }
  useEffect(() => () => flight.current?.abort(), [])
  useEffect(() => {
    if (place && (!entries.includes(place.provider) || !props.background.ids().includes(place.project.sessionId))) {
      display(undefined)
      setError(true)
    }
  }, [place, entries, ids, props.background])
  const [pending, setPending] = useState<Destination | Project>()
  const [error, setError] = useState(props.failure)
  const pageSize = entries.find(entry => entry.id === active)?.pageSize
  const [offset, setOffset] = useState(0)
  const [term, setTerm] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim().toLowerCase()), 250)
    return () => clearTimeout(timer)
  }, [query])
  const candidates: string[] = pageSize && ids ? JSON.parse(ids).filter((id: string) =>
    sessionTitle(id).toLowerCase().includes(term)) : []
  const start = offset < candidates.length ? offset : 0
  const end = Math.min(candidates.length, start + (pageSize ?? 0))
  const pageIds = pageSize && ids ? JSON.stringify(candidates.slice(start, end)) : ids
  const results = useProjects(entries, pageIds, revision, active)
  const recent = readShortcut()
  const [previous, rememberOrigin] = useState(props.previous)
  const [request, showChat] = useState<Request>()
  const split = useRef<HTMLDivElement>(null)
  const { assistant, background } = props
  const deliveries = useMemo<Results>(() => ({
    resolve: (task, signal) => assistant ? resolveDelivery(background, entries, assistant, task, signal) : Promise.resolve(undefined),
    open(next) {
      flight.current?.abort()
      navigation.cancel()
      setPending(undefined)
      rememberProject(next.provider, next.project)
      rememberOrigin(next.project.sessionId)
      display(next)
      showChat((split.current?.clientWidth ?? 0) <= 800 ? undefined :
        { link: linkFor(next.provider, next.project, sessionTitle(next.project.sessionId)) })
    },
  }), [assistant, background, entries, navigation, sessionTitle])
  const ask = props.assistant && ((link?: Link) => {
    cancel()
    setPending(undefined)
    showChat(link ? { link } : { mode: entries.find(entry => !entry.utility && entry.id === active)?.title() })
  })
  const last = recent && !query && !active && entries.find(entry =>
    results.get(entry)?.some(item => projectKey(entry, item) === recent))
  const resume = last && results.get(last)?.find(item => projectKey(last, item) === recent)
  const selected = entries.flatMap(entry => (results.get(entry) ?? [])
    .filter(row => !entry.utility && row.objectId && row.sessionId === previous)
    .map(row => linkFor(entry, row, sessionTitle(row.sessionId))))
  const current = selected.length === 1 ? selected[0]
    : last && resume && resume.objectId ? linkFor(last, resume, sessionTitle(resume.sessionId)) : undefined
  function switchMode(id: string) {
    cancel()
    setPending(undefined)
    setOffset(0)
    selectMode(id)
  }
  function refresh() {
    cancel()
    dismiss()
    setError(false)
    setPending(undefined)
    reload(n => n + 1)
  }
  async function open(entry: Workbench, item: Project, target?: Destination) {
    cancel()
    const action = target ?? item
    setPending(action)
    dismiss()
    setError(false)
    if (target && entry.factory) {
      const controller = flight.current = new AbortController()
      try {
        const next = await resolveProject(props.background, entry, item, target, controller.signal)
        if (controller.signal.aborted) return
        if (!entry.utility) {
          rememberOrigin(next.project.sessionId)
          rememberProject(entry, next.project)
        }
        showChat(undefined)
        display(next)
      } catch {
        if (!controller.signal.aborted) { setError(true); reload(n => n + 1) }
      } finally {
        if (flight.current === controller) setPending(undefined)
      }
      return
    }
    const outcome = target ? await navigation.open(entry, item, target, true)
      : await navigation.chat(item.sessionId, { provider: entry, project: item })
    if (outcome === 'ok') {
      if (target) rememberProject(entry, item)
      else rememberSession(entry, item)
    }
    if (outcome === 'unavailable') {
      display(undefined)
      setError(true)
      reload(n => n + 1)
    }
    setPending(previous => previous === action ? undefined : previous)
  }
  return <PanelRoot className={css.root} data-personal-workbench="">
    <div ref={split} className={css.split}>
    {place && <ProjectView place={place} retain={props.retain} t={t}
      SessionProvider={props.SessionProvider} renderSlot={props.renderSlot}
      back={() => { cancel(); display(undefined); showChat(undefined); refresh() }}
      ask={ask && !place.provider.utility ? (() => ask(linkFor(place.provider, place.project, sessionTitle(place.project.sessionId)))) : undefined}
      chat={() => open(place.provider, place.project)} />}
    <div className={css.scroll} hidden={!!place}>
      <div className={css.page}>
        <header className={css.header}>
          <h1>{t('desk')}</h1>
          <div className={css.utilities} role="group" aria-label={t('tools')}>
          {entries.filter(entry => entry.utility).map(entry => <button type="button" key={entry.id}
            aria-pressed={entry.launch ? undefined : active === entry.id}
            onClick={() => {
              cancel()
              if (!entry.launch) switchMode(active === entry.id ? '' : entry.id)
              else { try { setError(!entry.launch()) } catch { setError(true) } }
            }}>{entry.title()}</button>)}
          </div>
          <button type="button" className={css.back} onClick={back}><ChatIcon />{t('back')} <Arrow /></button>
        </header>
        {ask && !request && <section className={css.mainChat} aria-label={PERSON_NAME}>
          <div className={css.summary}>
            <span className={css.bubble}><ChatIcon /></span>
            <div><h2>{PERSON_NAME}</h2><p>{current?.label || entries.find(entry => entry.id === active)?.title() || t('agentHint')}</p></div>
          </div>
          <div className={css.controls}>
            <button type="button" className={css.primary} onClick={() => ask(current)}>{t('talk')} <Arrow /></button>
          </div>
        </section>}
        {last && resume && <button type="button" className={css.resume} disabled={pending === resume.actions[0]}
          onClick={() => open(last, resume, resume.actions[0])}>
          <span>{t('resume')}</span><strong>{last.title()} · {resume.title}</strong>
          <span>{resume.actions[0]!.label} <Arrow /></span>
        </button>}
        <div className={css.tools}>
          <label className={css.find}>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8.5" cy="8.5" r="6"/><path d="m13 13 5 5"/></svg>
            <input type="search" value={query} onChange={event => { setOffset(0); search(event.target.value) }} placeholder={t('search')} aria-label={t('search')} />
          </label>
          <button type="button" className={css.refresh} aria-label={t('refresh')} title={t('refresh')} onClick={refresh}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M16 8a6.5 6.5 0 1 0 0 5m0-10v5h-5"/></svg>
          </button>
        </div>
        {(entries.some(entry => !entry.utility) || active) && <div className={css.filters} role="group" aria-label={t('modes')}>
          <button type="button" aria-pressed={!active} onClick={() => switchMode('')}>{t('all')}</button>
          {entries.filter(entry => !entry.utility).map(entry => entry.launch ? <button type="button" key={entry.id}
            onClick={() => {
              cancel()
              try { setError(!entry.launch?.()) } catch { setError(true) }
            }}>{entry.title()} <Arrow /></button> : <button type="button" key={entry.id} aria-pressed={active === entry.id}
            onClick={() => switchMode(entry.id)}>{entry.title()}</button>)}
        </div>}
        {pageSize && <div className={css.paging}>
          <small>{t('pageHint')} · {end ? start + 1 : 0}–{end} / {candidates.length}</small>
          <button type="button" disabled={!start} onClick={() => setOffset(start - pageSize)}>{t('prev')}</button>
          <button type="button" disabled={end >= candidates.length} onClick={() => setOffset(end)}>{t('next')}</button>
        </div>}
        {error && <div role="alert" className={css.alert}>{t('unavailable')} <button type="button" onClick={refresh}>{t('refresh')}</button></div>}
        {entries.length === 0 && <p className={css.empty}>{t('noProvider')}</p>}
        {entries.filter(entry => !entry.launch && (active ? entry.id === active : !entry.utility)).map(entry => <Group key={entry.id} items={results.get(entry)} navigationCancel={cancel} {...{ t, entry, query, sessionTitle, open, ask, pending, refresh }} />)}
      </div>
    </div>
    {props.assistant && request && <Chat results={deliveries} t={t} assistant={props.assistant} request={request}
      SessionProvider={props.SessionProvider} renderSlot={props.renderSlot} subscribe={subscribe} dismiss={() => showChat(undefined)} />}
    </div>
  </PanelRoot>
}

function Group({ navigationCancel, entry, items, t, query, sessionTitle, open, ask, pending, refresh }: {
  navigationCancel(): void
  entry: Workbench
  items: readonly Project[] | null | undefined
  t: Props['t']
  query: string
  sessionTitle: Face['sessionTitle']
  open(provider: Workbench, item: Project, target?: Destination): void
  ask: ((link?: Link) => void) | undefined
  pending: Destination | Project | undefined
  refresh(): void
}) {
  const Icon = entry.icon ?? Mark
  const [choices, choose] = useState<Record<string, string>>({})
  const matches = items && groupProjects(items.filter(item =>
    entry.pageSize || [entry.title(), item.title, item.subtitle].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
  return <section className={css.group}>
    <h2><Icon size={21} />{entry.title()} {matches && <small>{matches.length}</small>}</h2>
    {items === undefined && <p role="status">{t('loading')}</p>}
    {items === null && <div role="alert" className={css.alert}>{t('failed')} <button type="button" onClick={refresh}>{t('retry')}</button></div>}
    {items?.length === 0 && <div className={css.empty}><strong>{t(entry.pageSize ? 'noRooms' : 'empty')}</strong>{!entry.pageSize && <p>{t('hint')}</p>}</div>}
    {items && items.length > 0 && !matches?.length && <p>{t('noMatch')}</p>}
    <div className={css.grid}>
      {matches?.map(({ key, rows }) => {
        const item = rows.find(row => row.sessionId === choices[key]) ?? preferred(entry, rows)
        return <article key={key} className={css.project}>
          <div className={css.art} aria-hidden="true"><Icon size={28} /></div>
          <div className={css.details}>
            <h3>{item.title}</h3>
            {item.subtitle && <p>{item.subtitle}</p>}
            {!item.sessionId && <p>{t('firstOpen')}</p>}
            {rows.length > 1 && <select className={css.sessions} aria-label={t('discussion')} value={item.sessionId}
              onChange={event => {
                navigationCancel()
                choose({ ...choices, [key]: event.target.value })
              }}>
              {rows.map((row, index) => <option key={row.sessionId} value={row.sessionId}>
                {index + 1} · {sessionTitle(row.sessionId)}
              </option>)}
            </select>}
            <div className={css.actions}>
              {item.actions.map((target, i) => <button type="button" key={i} disabled={pending === target}
                onClick={() => open(entry, item, target)}>{pending === target ? t('opening') : target.label}{!i && <Arrow />}</button>)}
              {ask && !entry.utility && item.objectId && item.sessionId && <button type="button" onClick={() => ask(linkFor(entry, item, sessionTitle(item.sessionId)))}>{t('ask')}</button>}
              {item.sessionId && item.objectId && <button type="button" disabled={pending === item} onClick={() => open(entry, item)}>
                <ChatIcon />{pending === item ? t('opening') : t('projectChat')}
              </button>}
            </div>
          </div>
        </article>
      })}
    </div>
  </section>
}
