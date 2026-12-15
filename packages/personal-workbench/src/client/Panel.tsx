import { useEffect, useState, useSyncExternalStore } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import type { Project, Registry, Workbench, Destination } from './registry.ts'
import type { Navigation } from './navigation.ts'
import { groupProjects, preferred, projectKey, readShortcut, rememberProject, rememberSession, setMainChat } from './projects.ts'
import css from './Panel.module.css'

export interface Face {
  registry: Registry
  navigation: Navigation
  failure(): boolean
  dismiss(): void
  subscribe(listener: () => void): () => void
  catalog(): string
  sessionTitle(id: string): string
  back(): void
}
type Props = Face & PropsLocale<'personalWorkbench'>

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

function MainChat({ t, ids, sessionTitle, open }: Pick<Props, 't' | 'sessionTitle'> & {
  ids: string
  open(id: string): void
}) {
  const [main, setMain] = useState(() => readShortcut('main'))
  const [draft, edit] = useState<string>()
  const [failed, fail] = useState(false)
  const available: string[] = ids ? JSON.parse(ids) : []
  const valid = available.includes(main)
  const title = (id: string) => sessionTitle(id) || t('untitled')
  function save(id: string) {
    if (id && !available.includes(id)) return
    if (!setMainChat(id)) { fail(true); return }
    fail(false)
    setMain(id)
    edit(undefined)
  }
  if (!available.length && !main) return null
  return <section className={css.mainChat} aria-label={t('main')}>
    <div className={css.summary}>
      <span className={css.bubble}><ChatIcon /></span>
      <div>
        <h2>{t('main')}</h2>
        {draft === undefined && <p>{valid ? title(main) : !ids ? t('loading') : main ? t('missing') : t('mainHint')}</p>}
      </div>
    </div>
    {draft === undefined ? <div className={css.controls}>
      {valid && <button type="button" className={css.primary} onClick={() => open(main)}>{t('chat')} <Arrow /></button>}
      <button type="button" onClick={() => edit(valid ? main : '')}>{t(valid ? 'change' : 'setMain')}</button>
    </div> : <>
      <select className={css.sessions} aria-label={t('choose')} value={available.includes(draft) ? draft : ''} onChange={e => edit(e.target.value)}>
        <option value="" disabled>{t('choose')}</option>
        {available.map((id, index) => <option key={id} value={id}>{index + 1} · {title(id)}</option>)}
      </select>
      <div className={css.controls}>
        <button type="button" className={css.primary} disabled={!available.includes(draft)} onClick={() => save(draft)}>{t('save')}</button>
        {main && <button type="button" onClick={() => save('')}>{t('unset')}</button>}
        <button type="button" onClick={() => { fail(false); edit(undefined) }}>{t('cancel')}</button>
      </div>
    </>}
    {failed && <p role="alert">{t('storage')}</p>}
  </section>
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
      if (active && active !== entry.id) continue
      void Promise.resolve().then(() => entry.list(available, signal))
        .then(rows => rows.filter(row => known.has(row.sessionId) && row.actions.length))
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
  const [focus, setFocus] = useState(false)
  const [pending, setPending] = useState<Destination | Project>()
  const [error, setError] = useState(props.failure)
  const results = useProjects(entries, ids, revision, active)
  const [recent] = useState(() => readShortcut('recent'))
  const last = recent && !query && !active && entries.find(entry =>
    results.get(entry)?.some(item => projectKey(entry, item) === recent))
  const resume = last && results.get(last)?.find(item => projectKey(last, item) === recent)
  function switchMode(id: string) {
    navigation.cancel()
    setPending(undefined)
    selectMode(id)
  }
  function refresh() {
    navigation.cancel()
    dismiss()
    setError(false)
    setPending(undefined)
    reload(n => n + 1)
  }
  async function open(entry: Workbench, item: Project, target?: Destination) {
    const action = target ?? item
    setPending(action)
    dismiss()
    setError(false)
    const outcome = target ? await navigation.open(entry, item, target, focus)
      : await navigation.chat(item.sessionId, { provider: entry, project: item })
    if (outcome === 'ok') {
      if (target) rememberProject(entry, item)
      else rememberSession(entry, item)
    }
    if (outcome === 'unavailable') {
      setError(true)
      reload(n => n + 1)
    }
    setPending(previous => previous === action ? undefined : previous)
  }
  return <PanelRoot className={css.root} data-personal-workbench="">
    <div className={css.scroll}>
      <div className={css.page}>
        <header className={css.header}>
          <h1>{t('desk')}</h1>
          <button type="button" className={css.back} onClick={back}><ChatIcon />{t('back')} <Arrow /></button>
        </header>
        <MainChat {...{ t, ids, sessionTitle }} open={async id => {
          dismiss()
          setError(await navigation.chat(id) === 'unavailable')
        }} />
        {last && resume && <button type="button" className={css.resume} disabled={pending === resume.actions[0]}
          onClick={() => open(last, resume, resume.actions[0])}>
          <span>{t('resume')}</span><strong>{last.title()} · {resume.title}</strong>
          <span>{resume.actions[0]!.label} <Arrow /></span>
        </button>}
        <div className={css.tools}>
          <label className={css.find}>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8.5" cy="8.5" r="6"/><path d="m13 13 5 5"/></svg>
            <input type="search" value={query} onChange={event => search(event.target.value)} placeholder={t('search')} aria-label={t('search')} />
          </label>
          <div className={css.segment} role="group" aria-label={t('layout')}>
            {[false, true].map(full => <button key={String(full)} type="button" aria-pressed={focus === full} onClick={() => setFocus(full)}>{t(full ? 'focus' : 'dock')}</button>)}
          </div>
          <button type="button" className={css.refresh} aria-label={t('refresh')} title={t('refresh')} onClick={refresh}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M16 8a6.5 6.5 0 1 0 0 5m0-10v5h-5"/></svg>
          </button>
        </div>
        {entries.length > 1 && <div className={css.filters} role="group" aria-label={t('modes')}>
          <button type="button" aria-pressed={!active} onClick={() => switchMode('')}>{t('all')}</button>
          {entries.map(entry => <button type="button" key={entry.id} aria-pressed={active === entry.id}
            onClick={() => switchMode(entry.id)}>{entry.title()}</button>)}
        </div>}
        {error && <div role="alert" className={css.alert}>{t('unavailable')} <button type="button" onClick={refresh}>{t('refresh')}</button></div>}
        {entries.length === 0 && <p className={css.empty}>{t('noProvider')}</p>}
        {entries.filter(entry => !active || entry.id === active).map(entry => <Group key={entry.id} items={results.get(entry)} navigationCancel={navigation.cancel} {...{ t, entry, query, sessionTitle, open, pending, refresh }} />)}
      </div>
    </div>
  </PanelRoot>
}

function Group({ navigationCancel, entry, items, t, query, sessionTitle, open, pending, refresh }: {
  navigationCancel(): void
  entry: Workbench
  items: readonly Project[] | null | undefined
  t: Props['t']
  query: string
  sessionTitle: Face['sessionTitle']
  open(provider: Workbench, item: Project, target?: Destination): void
  pending: Destination | Project | undefined
  refresh(): void
}) {
  const Icon = entry.icon ?? Mark
  const [choices, choose] = useState<Record<string, string>>({})
  const matches = items && groupProjects(items.filter(item =>
    [entry.title(), item.title, item.subtitle].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
  return <section className={css.group}>
    <h2><Icon size={21} />{entry.title()} {matches && <small>{matches.length}</small>}</h2>
    {items === undefined && <p role="status">{t('loading')}</p>}
    {items === null && <div role="alert" className={css.alert}>{t('failed')} <button type="button" onClick={refresh}>{t('retry')}</button></div>}
    {items?.length === 0 && <div className={css.empty}><strong>{t('empty')}</strong><p>{t('hint')}</p></div>}
    {items && items.length > 0 && !matches?.length && <p>{t('noMatch')}</p>}
    <div className={css.grid}>
      {matches?.map(({ key, rows }) => {
        const item = rows.find(row => row.sessionId === choices[key]) ?? preferred(entry, rows)
        return <article key={key} className={css.project}>
          <div className={css.art} aria-hidden="true"><Icon size={28} /></div>
          <div className={css.details}>
            <h3>{item.title}</h3>
            {item.subtitle && <p>{item.subtitle}</p>}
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
              {item.objectId && <button type="button" disabled={pending === item} onClick={() => open(entry, item)}>
                <ChatIcon />{pending === item ? t('opening') : t('projectChat')}
              </button>}
            </div>
          </div>
        </article>
      })}
    </div>
  </section>
}
