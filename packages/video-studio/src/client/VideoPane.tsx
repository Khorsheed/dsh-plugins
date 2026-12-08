/**
 * The 剪辑 tab body: the project list, and an open project's four tabs —
 * 素材 (sources, speakers, jobs), 文稿 (transcript rough cut), 导出, 设置
 * (project / show / global layers). Data is re-read when the conversation
 * writes a video place (the destination follower's write signal), every few
 * seconds only while a job or a model download runs, and otherwise on a slow
 * fallback while the page is in view (another tab, a host restart).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChipRow, PanelHeader, PanelRoot, UnderlineTabs, browserOnHost, type PanelAction } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { formatClock } from '../core/timeline.ts'
import { holdInteraction, interactionHandlers, subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { VIDEO_KIND, type VideoNavParams } from './definition.tsx'
import type {
  EffectiveSetting, GlobalConfig, SettingValue, Job, MediaFile, ModelStatus, Overview, Project, ProjectView, SettingKey, Show, Speaker,
} from '../types.ts'
import type { RemoteResult, VideoPaneProps } from './contract.ts'
import type { VideoStudioKey } from './locales.ts'
import type { VideoTab } from './store.ts'
import { TranscriptTab } from './TranscriptTab.tsx'
import css from './VideoPane.module.css'

type T = VideoPaneProps['t']

async function value<V>(answer: Promise<RemoteResult<V>>): Promise<V> {
  const result = await answer
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

function useNotice(): [string | null, (e: unknown) => void, () => void] {
  const [notice, setNotice] = useState<string | null>(null)
  const report = useCallback((e: unknown) => setNotice(e instanceof Error ? e.message : String(e)), [])
  return [notice, report, () => setNotice(null)]
}

/** While something runs in the background (a job, a model download): its progress is only seen by reading. */
const BUSY_MS = 3000
/** Otherwise: a slow re-read while in view catches what the conversation does not announce. */
const FALLBACK_MS = 30_000

/**
 * Read a loader, again when `deps` change and whenever the conversation writes
 * a video place; then every few seconds while `busy` says a background job
 * runs, else on the slow visible-only fallback. `fallback: false` reads only
 * on writes (the session binding).
 */
function useLive<V>(
  load: () => Promise<V>,
  deps: readonly unknown[],
  options: { readonly busy?: (data: V) => boolean; readonly fallback?: boolean } = {},
): { data: V | undefined; error: string | undefined; reload: () => void } {
  const [data, setData] = useState<V>()
  const [error, setError] = useState<string>()
  const [tick, setTick] = useState(0)
  const loadRef = useRef(load)
  loadRef.current = load
  const optionsRef = useRef(options)
  optionsRef.current = options
  useEffect(() => subscribeWrites(VIDEO_KIND, () => { setTick((n) => n + 1) }), [])
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () => {
      let next: V | undefined
      loadRef.current().then(
        (d) => {
          if (cancelled) return
          next = d
          setData(d)
          setError(undefined)
        },
        (e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e.message : String(e))
        },
      ).finally(() => {
        if (cancelled) return
        const { busy, fallback = true } = optionsRef.current
        const running = next !== undefined && busy?.(next) === true
        if (!running && !fallback) return
        timer = setTimeout(() => {
          if (running || document.visibilityState === 'visible') run()
          else timer = setTimeout(run, FALLBACK_MS)
        }, running ? BUSY_MS : FALLBACK_MS)
      })
    }
    run()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps are the caller's
  }, [...deps, tick])
  return { data, error, reload: () => setTick((n) => n + 1) }
}

/** A model download in progress (the overview's only background work). */
const downloading = (o: Overview): boolean => o.models.some((m) => m.state === 'downloading')
/** A project still being imported or transcribed. */
const processing = (o: Overview): boolean => downloading(o) || o.projects.some((x) => x.status === 'processing')

/** One shared <audio> for every ▶ in the pane. */
function usePlayer(): { playing: string | null; play: (key: string, load: () => Promise<string>) => void } {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  useEffect(() => () => audio.current?.pause(), [])
  const play = (key: string, load: () => Promise<string>) => {
    if (playing === key) {
      audio.current?.pause()
      setPlaying(null)
      return
    }
    audio.current?.pause()
    setPlaying(key)
    load().then(
      (url) => {
        const el = new Audio(url)
        audio.current = el
        el.onended = () => setPlaying((k) => (k === key ? null : k))
        void el.play().catch(() => setPlaying(null))
      },
      () => setPlaying(null),
    )
  }
  return { playing, play }
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}

/** A speaker's display name: their name, or 「说话人 N」 by position. */
function speakerLabel(t: T, project: Project, sp: Speaker | undefined): string {
  if (!sp) return '?'
  return sp.name || t('speakers.unnamed', { n: String(project.speakers.indexOf(sp) + 1) })
}

function speakerClass(sp: Speaker | undefined): string {
  return css[`sp_${sp?.color ?? 's1'}`] ?? ''
}

// ───────────────────────── root ─────────────────────────

/**
 * The navigation revision each session's pane last applied, page-wide: a pane
 * remounts whenever the sidebar does, and the tab keeps its last navigation —
 * applying it again would pull the panel back from where the person went.
 */
const appliedNavigation = new Map<string, number>()

export function VideoPane(props: VideoPaneProps): ReactNode {
  const projectId = props.useStore((s) => s.projectId)
  // The tab's navigation (`openTab('video-studio', { params })`: a
  // destination, a desk row's 打开 →), applied once per revision.
  const navigation = (props as { useTabInfo?: () => { tab?: { navigation?: { params?: unknown; revision?: number } } } }).useTabInfo?.().tab?.navigation
  const navRevision = navigation?.revision ?? 0
  const navParams = navigation?.params as Partial<VideoNavParams> | undefined
  const asked = navRevision > 0 && navRevision !== appliedNavigation.get(props.sessionId) && typeof navParams?.projectId === 'string'
  const navigated = useRef(false)
  const askedRef = useRef(asked)
  askedRef.current = asked
  useEffect(() => {
    if (!asked) return
    navigated.current = true
    appliedNavigation.set(props.sessionId, navRevision)
    const params = navParams as VideoNavParams
    props.actions.open(params.projectId)
    if (params.groupId !== undefined) {
      props.actions.tab('transcript')
      props.actions.focus(params.groupId)
    } else if (params.tab !== undefined) {
      props.actions.tab(params.tab)
    }
  }, [asked, navRevision, navParams, props.sessionId, props.actions])
  const binding = useLive(() => value(props.bound()), [props.sessionId], { fallback: true })
  const previousBinding = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    previousBinding.current = undefined
    navigated.current = false
  }, [props.sessionId])
  useEffect(() => {
    if (binding.data === undefined) return
    const previous = previousBinding.current
    previousBinding.current = binding.data
    if (previous === undefined) {
      if (!navigated.current && !askedRef.current && binding.data !== null) props.actions.open(binding.data)
      return
    }
    if (binding.data !== previous) props.actions.open(binding.data)
  }, [binding.data, props.actions])
  return (
    <PanelRoot className={css.root} {...interactionHandlers}>
      {projectId ? <ProjectScreen p={props} projectId={projectId} /> : <ListScreen p={props} boundId={binding.data ?? null} />}
    </PanelRoot>
  )
}

// ───────────────────────── list ─────────────────────────

function ListScreen({ p, boundId }: { p: VideoPaneProps; boundId: string | null }): ReactNode {
  const { t } = p
  const ov = useLive(() => value(p.overview()), [], { busy: processing })
  const [creating, setCreating] = useState(false)
  const [notice, report, clear] = useNotice()
  const actions: PanelAction[] = [
    { id: 'refresh', label: t('action.refresh'), icon: <span aria-hidden="true">↻</span>, onSelect: () => ov.reload() },
  ]
  const open = (id: string) => {
    value(p.bind(id)).catch(() => undefined)
    p.actions.open(id)
  }
  const o = ov.data
  return (
    <>
      <PanelHeader title={t('list.title')} moreLabel={t('action.more')} actions={actions}
        extra={<button type="button" className={css.primary} onClick={() => setCreating((v) => !v)}>＋ {t('list.new')}</button>} />
      <div className={css.body}>
        {notice && <Notice text={notice} onClose={clear} />}
        {ov.error && <div className={css.error}>{t('state.error', { reason: ov.error })}</div>}
        {!o && !ov.error && <div className={css.muted}>{t('state.loading')}</div>}
        {o && <Warnings t={t} o={o} onDownload={() => value(p.downloadModels()).then(() => ov.reload(), report)} />}
        {o && creating && <NewProject p={p} o={o} onDone={(view) => { setCreating(false); p.actions.open(view.project.id) }} onCancel={() => setCreating(false)} onError={report} />}
        {o && !o.projects.length && !creating && <div className={css.empty}>{t('list.empty')}</div>}
        {o && <ProjectGroups t={t} o={o} boundId={boundId} onOpen={open} />}
      </div>
    </>
  )
}

function Warnings({ t, o, onDownload }: { t: T; o: Overview; onDownload: () => void }): ReactNode {
  const missing = o.models.filter((m) => m.state !== 'installed')
  const downloading = o.models.some((m) => m.state === 'downloading')
  return (
    <>
      {!o.toolchain.ffmpeg && <div className={css.warn}>{t('warn.noFfmpeg')}</div>}
      {!o.engine && <div className={css.warn}>{t('warn.noEngine')}</div>}
      {missing.length > 0 && (
        <div className={css.warn}>
          <span>{t('warn.models')}</span>
          {downloading
            ? <ModelList t={t} models={o.models} />
            : <button type="button" className={css.btn} onClick={onDownload}>{t('warn.modelsDownload')}</button>}
        </div>
      )}
    </>
  )
}

function ProjectGroups({ t, o, boundId, onOpen }: { t: T; o: Overview; boundId: string | null; onOpen: (id: string) => void }): ReactNode {
  const groups: Array<{ show: Show | null; items: Overview['projects'] }> = [
    ...o.shows.map((show) => ({ show, items: o.projects.filter((x) => x.showId === show.id) })),
    { show: null, items: o.projects.filter((x) => !x.showId || !o.shows.some((s) => s.id === x.showId)) },
  ].filter((g) => g.items.length || g.show)
  return (
    <>
      {groups.map((g) => (
        <section key={g.show?.id ?? 'none'} className={css.group}>
          <div className={css.groupHead}>
            <b>{g.show?.name ?? t('list.noShow')}</b>
            {g.show && <span className={css.muted}>{t('list.showMeta', { count: String(g.items.length), voices: String(g.show.voiceprints.length) })}</span>}
          </div>
          {g.items.map((x) => (
            <button key={x.id} type="button" className={css.row} onClick={() => onOpen(x.id)}>
              <span className={css.rowMain}>
                <b>{x.name}</b>
                <small>{t('list.projectMeta', { status: t(`status.${x.status}` as VideoStudioKey), duration: formatClock(x.durationSec), output: formatClock(x.outputSec) })}</small>
              </span>
              {x.id === boundId && <span className={css.pill}>{t('list.boundHere')}</span>}
              <span className={css.when}>{x.updatedAt.slice(5, 10)}</span>
            </button>
          ))}
        </section>
      ))}
    </>
  )
}

function NewProject({ p, o, onDone, onCancel, onError }: { p: VideoPaneProps; o: Overview; onDone: (v: ProjectView) => void; onCancel: () => void; onError: (e: unknown) => void }): ReactNode {
  const { t } = p
  const [name, setName] = useState('')
  const [showId, setShowId] = useState<string | null>(o.shows[o.shows.length - 1]?.id ?? null)
  const [newShow, setNewShow] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    try {
      let sid = showId
      if (newShow !== null && newShow.trim()) sid = (await value(p.createShow(newShow.trim()))).id
      onDone(await value(p.createProject({ name, showId: sid })))
    } catch (e) {
      onError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className={css.form} onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <label className={css.field}><span>{t('new.name')}</span>
        <input id="vs-new-name" value={name} placeholder={t('new.namePlaceholder')} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <div className={css.field}><span>{t('new.show')}</span>
        <div className={css.chips}>
          {o.shows.map((s) => (
            <button key={s.id} type="button" className={css.chip} data-on={newShow === null && showId === s.id} onClick={() => { setShowId(s.id); setNewShow(null) }}>{s.name}</button>
          ))}
          <button type="button" className={css.chip} data-on={newShow === null && showId === null} onClick={() => { setShowId(null); setNewShow(null) }}>{t('list.noShow')}</button>
          <button type="button" className={css.chip} data-on={newShow !== null} onClick={() => setNewShow('')}>{t('new.newShow')}</button>
        </div>
      </div>
      {newShow !== null && <input id="vs-new-show" className={css.input} value={newShow} placeholder={t('new.newShowPlaceholder')} onChange={(e) => setNewShow(e.target.value)} />}
      {(showId || newShow !== null) && <div className={css.muted}>{t('new.inherits')}</div>}
      <div className={css.actions}>
        <button type="button" className={css.btn} onClick={onCancel}>{t('action.cancel')}</button>
        <button type="submit" className={css.primary} disabled={busy || !name.trim()}>{t('action.create')}</button>
      </div>
    </form>
  )
}

// ───────────────────────── project ─────────────────────────

function ProjectScreen({ p, projectId }: { p: VideoPaneProps; projectId: string }): ReactNode {
  const { t } = p
  const tab = p.useStore((s) => s.tab)
  const rev = p.useStore((s) => s.rev)
  const view = useLive(() => value(p.project(projectId)), [projectId, rev], { busy: (x) => x.jobs.some((j) => j.state === 'running' || j.state === 'queued') })
  const ov = useLive(() => value(p.overview()), [rev], { busy: downloading })
  const [notice, report, clear] = useNotice()
  const player = usePlayer()
  const v = view.data
  const reviewing = tab === 'transcript' && v !== undefined && pendingCount(v.project) > 0
  useEffect(() => reviewing || player.playing !== null ? holdInteraction() : undefined, [reviewing, player.playing])
  /** Run a mutation that answers the new view. */
  const act = (fn: () => Promise<RemoteResult<ProjectView>>) => value(fn()).then(() => view.reload(), report)

  const tabs = [
    { id: 'sources' as const, label: t('tabs.sources'), badge: v && v.jobs.some((j) => j.state === 'running') ? '•' : undefined },
    { id: 'transcript' as const, label: t('tabs.transcript'), badge: v ? pendingBadge(v.project) : undefined },
    { id: 'export' as const, label: t('tabs.export') },
    { id: 'settings' as const, label: t('tabs.settings') },
  ]
  return (
    <>
      <PanelHeader
        title={v?.project.name ?? t('state.loading')}
        meta={v?.show?.name}
        onBack={() => p.actions.open(null)}
        backLabel={t('action.back')}
        moreLabel={t('action.more')}
        actions={[{ id: 'refresh', label: t('action.refresh'), icon: <span aria-hidden="true">↻</span>, onSelect: () => view.reload() }]}
      />
      <UnderlineTabs tabs={tabs.map((x) => (x.badge ? x : { id: x.id, label: x.label }))} value={tab} onChange={(id: VideoTab) => p.actions.tab(id)} label={t('tabs.label')} />
      <div className={css.body}>
        {notice && <Notice text={notice} onClose={clear} />}
        {view.error && <div className={css.error}>{t('state.error', { reason: view.error })}</div>}
        {!v && !view.error && <div className={css.muted}>{t('state.loading')}</div>}
        {v && tab === 'sources' && <SourcesTab p={p} v={v} o={ov.data} act={act} report={report} player={player} reload={view.reload} />}
        {v && tab === 'transcript' && <TranscriptTab p={p} v={v} act={act} report={report} />}
        {v && tab === 'export' && <ExportTab p={p} v={v} o={ov.data} report={report} reload={view.reload} />}
        {v && tab === 'settings' && <SettingsTab p={p} v={v} o={ov.data} act={act} report={report} reloadOverview={ov.reload} />}
      </div>
    </>
  )
}

function pendingCount(p: Project): number {
  return new Set(p.edits.filter((e) => e.state === 'proposed').map((e) => e.group)).size
}

function pendingBadge(p: Project): string | undefined {
  const n = pendingCount(p)
  return n ? String(n) : undefined
}

type Act = (fn: () => Promise<RemoteResult<ProjectView>>) => Promise<void>
type Player = ReturnType<typeof usePlayer>

// ───────────────────────── 素材 ─────────────────────────

function SourcesTab({ p, v, o, act, report, player, reload }: { p: VideoPaneProps; v: ProjectView; o: Overview | undefined; act: Act; report: (e: unknown) => void; player: Player; reload: () => void }): ReactNode {
  const { t } = p
  const project = v.project
  const partIndex = new Map((project.referenceParts ?? []).map((pt, i) => [pt.sourceId, i + 1]))
  return (
    <>
      {o && <Warnings t={t} o={o} onDownload={() => value(p.downloadModels()).then(reload, report)} />}
      <div className={css.sect}>{t('sources.title')}</div>
      {project.sources.map((s) => (
        <div key={s.id} className={css.asset}>
          <span className={css.dot} data-role={s.role} />
          <span className={css.rowMain}>
            <b>{s.id === project.referenceId && !partIndex.size ? (s.hasVideo ? t('sources.referenceVideo') : t('sources.reference')) : s.role === 'video' ? t('sources.video') : t('sources.recording')}</b>
            {partIndex.has(s.id) && <span className={css.tag}>{t('sources.part', { n: String(partIndex.get(s.id)) })}</span>}
            <small title={s.path}>{basename(s.path)}</small>
          </span>
          <span className={css.meta}>{formatClock(s.durationSec)}{s.width ? ` · ${s.height}p` : ''}</span>
          {s.offsetSec !== 0 && <span className={css.tag}>{t('sources.offset', { sec: s.offsetSec.toFixed(2) })}</span>}
        </div>
      ))}
      <ImportPanel p={p} project={project} report={report} reload={reload} hero={project.sources.length === 0} />

      <JobList t={t} jobs={v.jobs.filter((j) => j.kind !== 'export')} onCancel={(id) => value(p.cancelJob(id)).then(reload, report)}
        onRetry={(job) => value(p.retryTranscribe(job.projectId)).then(reload, report)} />

      <div className={css.sect}>{t('speakers.title', { count: String(project.speakers.length) })}</div>
      {!project.speakers.length && <div className={css.muted}>{t('speakers.waiting')}</div>}
      {project.speakers.length > 0 && (
        <div className={css.share}>
          {project.speakers.map((s) => <i key={s.id} className={speakerClass(s)} style={{ flexGrow: Math.max(1, Math.round(s.speechSec)) }} />)}
        </div>
      )}
      {project.speakers.map((s) => (
        <SpeakerRow key={s.id} p={p} v={v} sp={s} act={act} player={player} />
      ))}
    </>
  )
}

/**
 * The import journey. Empty project: a hero that leads with the native folder
 * picker (host-local pages only) and keeps hand-typed paths one click away.
 * With sources: a compact button row, the same two surfaces unfolding inline.
 * A successful pick closes the manual box, so only one surface shows at a
 * time; both import through the same `importSources` path, 连续录制 included.
 */
function ImportPanel({ p, project, report, reload, hero }: { p: VideoPaneProps; project: Project; report: (e: unknown) => void; reload: () => void; hero: boolean }): ReactNode {
  const { t } = p
  const onHost = browserOnHost()
  const [paths, setPaths] = useState('')
  const [continuous, setContinuous] = useState(false)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [manual, setManual] = useState(!onHost)
  const [picked, setPicked] = useState<{ dir: string; files: MediaFile[] } | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const locked = project.transcript.length > 0
  const importPaths = async (list: string[]) => {
    if (!list.length) return
    setBusy(true)
    try {
      await value(p.importSources({ projectId: project.id, paths: list, continuous }))
      reload()
      setPaths('')
      setPicked(null)
      setContinuous(false)
    } catch (e) {
      report(e)
    } finally {
      setBusy(false)
    }
  }
  const pick = async () => {
    setPicking(true)
    try {
      const dir = await p.pickDirectory()
      if (!dir) return
      const files = await value(p.listMedia({ dir }))
      setPicked({ dir, files })
      setChecked(new Set(files.map((f) => f.path)))
      setManual(false)
    } catch (e) {
      report(e)
    } finally {
      setPicking(false)
    }
  }
  const continuousBox = (
    <label className={css.check} title={locked ? t('sources.continuousLocked') : undefined}>
      <input type="checkbox" checked={continuous} disabled={locked} onChange={(e) => setContinuous(e.target.checked)} />
      {t('sources.continuous')}
    </label>
  )
  const manualBox = manual && (
    <div className={css.manualBox}>
      <textarea id="vs-import-paths" className={css.textarea} rows={2} value={paths} placeholder={t('sources.importPlaceholder')} aria-label={t('sources.importLabel')} onChange={(e) => setPaths(e.target.value)} />
      <div className={css.actions}>
        {continuousBox}
        <button type="button" className={css.primary} disabled={busy || !paths.trim()}
          onClick={() => void importPaths(paths.split('\n').map((s) => s.trim()).filter(Boolean))}>{t('sources.import')}</button>
      </div>
    </div>
  )
  const pickedList = picked && (
    <div className={css.pickList}>
      <span className={css.muted} title={picked.dir}>{picked.dir}</span>
      {!picked.files.length && <span className={css.muted}>{t('sources.pickEmpty')}</span>}
      {picked.files.map((f) => (
        <label key={f.path} className={css.check} title={f.path}>
          <input type="checkbox" checked={checked.has(f.path)}
            onChange={(e) => setChecked((prev) => { const next = new Set(prev); if (e.target.checked) next.add(f.path); else next.delete(f.path); return next })} />
          <span className={css.dot} data-role={f.kind === 'video' ? 'video' : 'recording'} />
          <span className={css.pickName}>{f.name}</span>
          <span className={css.meta}>{formatBytes(f.bytes)}</span>
        </label>
      ))}
      <div className={css.actions}>
        {continuousBox}
        <button type="button" className={css.btn} onClick={() => setPicked(null)}>{t('action.cancel')}</button>
        <button type="button" className={css.primary} disabled={busy || checked.size === 0}
          onClick={() => void importPaths(picked.files.filter((f) => checked.has(f.path)).map((f) => f.path))}>{t('sources.importSelected', { count: String(checked.size) })}</button>
      </div>
    </div>
  )
  if (hero) {
    return (
      <div className={css.hero}>
        <div className={css.heroTitle}>{t('sources.heroTitle')}</div>
        <div className={css.heroSub}>{t('sources.heroSub')}</div>
        {onHost && <button type="button" className={`${css.primary} ${css.bigPrimary}`} disabled={busy || picking} onClick={() => void pick()}>{t('sources.pickFolder')}</button>}
        <div className={css.heroAlt}>
          <button type="button" className={css.linkBtn} onClick={() => setManual((v) => !v)}>{t('sources.manualPaths')}</button>
          <span> · {t('sources.heroAlt')}</span>
        </div>
        {manualBox}
        {pickedList}
      </div>
    )
  }
  return (
    <>
      <div className={css.importRow}>
        {onHost && <button type="button" className={css.btn} disabled={busy || picking} onClick={() => void pick()}>{t('sources.pickFolder')}</button>}
        <button type="button" className={css.btn} aria-pressed={manual} onClick={() => setManual((v) => !v)}>{t('sources.manualPaths')}</button>
      </div>
      {manualBox}
      {pickedList}
    </>
  )
}

function SpeakerRow({ p, v, sp, act, player }: { p: VideoPaneProps; v: ProjectView; sp: Speaker; act: Act; player: Player }): ReactNode {
  const { t } = p
  const project = v.project
  const [name, setName] = useState(sp.name)
  useEffect(() => setName(sp.name), [sp.name])
  const commit = () => {
    if (name.trim() !== sp.name) void act(() => p.renameSpeaker({ projectId: project.id, speakerId: sp.id, name: name.trim() }))
  }
  // sample: this speaker's longest segment, first 8 s, raw
  const sample = useMemo(() => {
    const segs = project.transcript.filter((s) => s.speakerId === sp.id).sort((a, b) => b.end - b.start - (a.end - a.start))
    const s = segs[0]
    return s ? { start: s.start, end: Math.min(s.end, s.start + 8) } : null
  }, [project.transcript, sp.id])
  const key = `sp:${sp.id}`
  return (
    <div className={css.speaker} data-new={!sp.name && !sp.voiceprintId}>
      <span className={`${css.dot} ${speakerClass(sp)}`} />
      <span className={css.rowMain}>
        <input id={`vs-speaker-${sp.id}`} className={css.inlineInput} value={name} placeholder={`${speakerLabel(t, project, sp)} · ${t('speakers.namePlaceholder')}`}
          onChange={(e) => setName(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
        <small>{sp.matchScore ? t('speakers.matched', { score: String(Math.round(sp.matchScore * 100)) }) : sp.voiceprintId ? t('speakers.saved') : project.showId ? t('speakers.new') : t('speakers.noShow')}</small>
      </span>
      <span className={css.meta}>{formatClock(sp.speechSec)}</span>
      {sample && (
        <button type="button" className={css.btn} aria-pressed={player.playing === key}
          onClick={() => player.play(key, () => value(p.clip({ projectId: project.id, start: sample.start, end: sample.end, raw: true })))}>
          {player.playing === key ? `■ ${t('action.stop')}` : `▶ ${t('action.play')}`}
        </button>
      )}
      {project.speakers.length > 1 && (
        <select id={`vs-merge-${sp.id}`} className={css.select} value="" aria-label={t('speakers.mergeInto')}
          onChange={(e) => { if (e.target.value) void act(() => p.mergeSpeakers({ projectId: project.id, fromId: sp.id, intoId: e.target.value })) }}>
          <option value="">{t('speakers.mergeInto')}</option>
          {project.speakers.filter((x) => x.id !== sp.id).map((x) => <option key={x.id} value={x.id}>{speakerLabel(t, project, x)}</option>)}
        </select>
      )}
    </div>
  )
}

function JobList({ t, jobs, onCancel, onRetry }: { t: T; jobs: Job[]; onCancel: (id: string) => void; onRetry?: (job: Job) => void }): ReactNode {
  const shown = jobs.filter((j) => j.state !== 'done' || Date.now() - Date.parse(j.updatedAt) < 10 * 60_000).slice(-6)
  if (!shown.length) return null
  return (
    <>
      <div className={css.sect}>{t('jobs.title')}</div>
      {shown.map((j) => (
        <div key={j.id} className={css.job} data-state={j.state}>
          <span className={css.rowMain}>
            <b>{j.label}</b>
            <small>
              {j.state === 'queued' && t('jobs.queued')}
              {j.state === 'running' && t('jobs.running', { percent: String(Math.round(j.progress * 100)) })}
              {j.state === 'done' && t('jobs.done')}
              {j.state === 'failed' && t('jobs.failed', { reason: j.error ?? '' })}
            </small>
            {(j.state === 'running' || j.state === 'queued') && <span className={css.prog}><i style={{ width: `${Math.round(j.progress * 100)}%` }} /></span>}
            {j.outputs?.length ? <small className={css.paths}>{j.outputs.map(basename).join(' · ')}</small> : null}
          </span>
          {(j.state === 'running' || j.state === 'queued') && <button type="button" className={css.btn} onClick={() => onCancel(j.id)}>{t('action.cancel')}</button>}
          {j.state === 'failed' && j.kind === 'transcribe' && onRetry && <button type="button" className={css.btn} onClick={() => onRetry(j)}>{t('action.retry')}</button>}
        </div>
      ))}
    </>
  )
}

// ───────────────────────── 导出 ─────────────────────────

function ExportTab({ p, v, o, report, reload }: { p: VideoPaneProps; v: ProjectView; o: Overview | undefined; report: (e: unknown) => void; reload: () => void }): ReactNode {
  const { t } = p
  const project = v.project
  const hasVideo = project.sources.some((s) => s.hasVideo)
  const [kinds, setKinds] = useState<Record<'audio' | 'video' | 'subtitles' | 'text', boolean>>({ audio: true, video: hasVideo, subtitles: true, text: false })
  const chosen = (Object.keys(kinds) as Array<keyof typeof kinds>).filter((k) => kinds[k] && (k !== 'video' || hasVideo))
  const rows: Array<{ k: keyof typeof kinds; title: string; spec: string; disabled?: boolean }> = [
    { k: 'audio', title: t('export.audio'), spec: t('export.audioSpec', { lufs: String(project.settings.audioLoudness) }) },
    { k: 'video', title: t('export.video'), spec: hasVideo ? t('export.videoSpec', { lufs: String(project.settings.videoLoudness) }) : t('export.noVideo'), disabled: !hasVideo },
    { k: 'subtitles', title: t('export.subtitles'), spec: t('export.subtitlesSpec') },
    { k: 'text', title: t('export.text'), spec: t('export.textSpec') },
  ]
  const exportDir = o ? o.global.exportDir.replace('{show}', v.show?.name ?? '未归类').replace('{episode}', project.name) : ''
  return (
    <>
      <div className={css.stats}>{t('transcript.stats', { duration: formatClock(v.durationSec), output: formatClock(v.outputSec) })}</div>
      {o && hasVideo && !o.toolchain.burnSubtitles && <div className={css.warn}>{t('warn.noSubtitleBurn')}</div>}
      {rows.map((r) => (
        <label key={r.k} className={css.exp} data-disabled={!!r.disabled}>
          <input id={`vs-export-${r.k}`} type="checkbox" checked={kinds[r.k] && !r.disabled} disabled={r.disabled} onChange={(e) => setKinds({ ...kinds, [r.k]: e.target.checked })} />
          <span className={css.rowMain}><b>{r.title}</b><small>{r.spec}</small></span>
        </label>
      ))}
      {exportDir && <div className={css.path}><span className={css.muted}>{t('export.dir')}</span><code title={exportDir}>{exportDir}</code></div>}
      <div className={css.actions}>
        <span className={css.muted}>{chosen.length ? '' : t('export.nothing')}</span>
        <button type="button" className={css.primary} disabled={!chosen.length || !project.referenceId}
          onClick={() => value(p.startExport({ projectId: project.id, kinds: chosen })).then(reload, report)}>{t('export.start')}</button>
      </div>
      <JobList t={t} jobs={v.jobs.filter((j) => j.kind === 'export')} onCancel={(id) => value(p.cancelJob(id)).then(reload, report)} />
    </>
  )
}

// ───────────────────────── 设置 ─────────────────────────

type Scope = 'project' | 'show' | 'global'

const EDITABLE: SettingKey[] = ['audioLoudness', 'videoLoudness', 'introMusic', 'outroMusic', 'subtitleStyle', 'pauseKeep', 'pauseThreshold', 'fillers']

function SettingsTab({ p, v, o, act, report, reloadOverview }: { p: VideoPaneProps; v: ProjectView; o: Overview | undefined; act: Act; report: (e: unknown) => void; reloadOverview: () => void }): ReactNode {
  const { t } = p
  const [scope, setScope] = useState<Scope>('project')
  const project = v.project
  const show = v.show
  const sourceLabel = (e: EffectiveSetting) => (e.source === 'project' ? t('settings.sourceProject') : e.source === 'show' ? t('settings.sourceShow') : t('settings.sourceGlobal'))
  return (
    <>
      <ChipRow label={t('settings.scope')} value={scope} onSelect={(id: Scope) => setScope(id)}
        chips={[{ id: 'project', label: t('settings.project') }, { id: 'show', label: show ? `${t('settings.show')} · ${show.name}` : t('settings.show') }, { id: 'global', label: t('settings.global') }]} />
      {scope === 'project' && (
        <>
          <div className={css.srow}>
            <span className={css.skey}>{t('new.name')}</span>
            <DraftInput id="vs-project-name" value={project.name} onCommit={(s) => void act(() => p.renameProject({ projectId: project.id, name: s }))} />
          </div>
          {v.effective.filter((e) => EDITABLE.includes(e.key)).map((e) => (
            <div key={e.key} className={css.srow} data-source={e.source}>
              <span className={css.skey}>{t(`key.${e.key}` as VideoStudioKey)}</span>
              <SettingEditor t={t} k={e.key} value={e.value} onChange={(val) => void act(() => p.projectSetting({ projectId: project.id, key: e.key, value: val, action: 'set' }))} />
              <span className={css.src} data-source={e.source}>{sourceLabel(e)}</span>
              {e.source === 'project' && (
                <span className={css.ops}>
                  {project.showId && <button type="button" className={css.btn} onClick={() => void act(() => p.projectSetting({ projectId: project.id, key: e.key, action: 'saveToShow' }))}>{t('settings.saveToShow')}</button>}
                  <button type="button" className={css.btn} onClick={() => void act(() => p.projectSetting({ projectId: project.id, key: e.key, action: 'reset' }))}>{t('settings.reset')}</button>
                </span>
              )}
            </div>
          ))}
        </>
      )}
      {scope === 'show' && !show && <div className={css.muted}>{t('settings.noShow')}</div>}
      {scope === 'show' && show && <ShowSettings p={p} show={show} report={report} onChanged={() => { reloadOverview(); void act(() => p.project(project.id)) }} />}
      {scope === 'global' && o && <GlobalSettings p={p} o={o} report={report} onChanged={reloadOverview} />}
    </>
  )
}

function SettingEditor({ t, k, value: val, onChange }: { t: T; k: SettingKey; value: unknown; onChange: (v: SettingValue) => void }): ReactNode {
  const id = `vs-setting-${k}`
  if (k === 'subtitleStyle') {
    return (
      <span className={css.seg}>
        {(['standard', 'big-center', 'bottom-bar'] as const).map((s) => (
          <button key={s} type="button" data-on={val === s} onClick={() => onChange(s)}>{t(`style.${s}` as VideoStudioKey)}</button>
        ))}
      </span>
    )
  }
  if (k === 'audioLoudness' || k === 'videoLoudness') {
    return (
      <span className={css.seg}>
        {[-16, -14, -19].map((n) => <button key={n} type="button" data-on={val === n} onClick={() => onChange(n)}>{t('unit.lufs', { value: String(n) })}</button>)}
      </span>
    )
  }
  if (k === 'pauseKeep' || k === 'pauseThreshold') {
    return <DraftInput id={id} value={String(val)} type="number" onCommit={(s) => { const n = Number(s); if (Number.isFinite(n) && n >= 0) onChange(n) }} />
  }
  if (k === 'fillers') {
    return <DraftInput id={id} value={(val as string[]).join(' ')} onCommit={(s) => onChange(s.split(/[\s,，、]+/).filter(Boolean))} />
  }
  return <DraftInput id={id} value={String(val ?? '')} placeholder={t('value.fileInLibrary')} onCommit={(s) => onChange(s.trim())} />
}

function DraftInput({ id, value: initial, onCommit, type = 'text', placeholder }: { id: string; value: string; onCommit: (s: string) => void; type?: string; placeholder?: string }): ReactNode {
  const [draft, setDraft] = useState(initial)
  useEffect(() => setDraft(initial), [initial])
  return (
    <input id={id} className={css.inlineInput} type={type} value={draft} placeholder={placeholder} step={type === 'number' ? 0.1 : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== initial) onCommit(draft) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}

function ShowSettings({ p, show, report, onChanged }: { p: VideoPaneProps; show: Show; report: (e: unknown) => void; onChanged: () => void }): ReactNode {
  const { t } = p
  const [confirming, setConfirming] = useState<string | null>(null)
  const set = (key: SettingKey, val: SettingValue) => value(p.updateShow({ showId: show.id, key, value: val })).then(onChanged, report)
  return (
    <>
      <div className={css.muted}>{t('settings.showHint')}</div>
      <div className={css.srow}>
        <span className={css.skey}>{t('new.name')}</span>
        <DraftInput id="vs-show-name" value={show.name} onCommit={(s) => value(p.updateShow({ showId: show.id, name: s })).then(onChanged, report)} />
      </div>
      {EDITABLE.map((k) => (
        <div key={k} className={css.srow}>
          <span className={css.skey}>{t(`key.${k}` as VideoStudioKey)}</span>
          <SettingEditor t={t} k={k} value={show.settings[k]} onChange={(val) => void set(k, val)} />
        </div>
      ))}
      <div className={css.sect}>{t('settings.voiceprints')}</div>
      <div className={css.muted}>{t('settings.voiceprintsHint', { count: String(show.voiceprints.length) })}</div>
      {show.voiceprints.map((vp) => (
        <div key={vp.id} className={css.vp}>
          <span className={`${css.dot} ${css[`sp_${vp.color}`] ?? ''}`} />
          <span className={css.rowMain}><b>{vp.name}</b><small>{t('settings.voiceprintMeta', { sec: String(Math.round(vp.sampleSec)), episodes: String(vp.episodes) })}</small></span>
          {confirming !== vp.id && <button type="button" className={css.danger} onClick={() => setConfirming(vp.id)}>{t('action.delete')}</button>}
          {confirming === vp.id && (
            <div className={css.ask}>
              <span>{t('settings.voiceprintConfirm', { name: vp.name })}</span>
              <button type="button" className={css.dangerFill} onClick={() => { setConfirming(null); void value(p.deleteVoiceprint({ showId: show.id, voiceprintId: vp.id })).then(onChanged, report) }}>{t('action.confirmDelete')}</button>
              <button type="button" className={css.btn} onClick={() => setConfirming(null)}>{t('action.cancel')}</button>
            </div>
          )}
        </div>
      ))}
    </>
  )
}

function GlobalSettings({ p, o, report, onChanged }: { p: VideoPaneProps; o: Overview; report: (e: unknown) => void; onChanged: () => void }): ReactNode {
  const { t } = p
  const g: GlobalConfig = o.global
  const set = (patch: Parameters<VideoPaneProps['setGlobal']>[0]) => value(p.setGlobal(patch)).then(onChanged, report)
  return (
    <>
      <div className={css.muted}>{t('settings.globalHint')}</div>
      {(['libraryDir', 'exportDir', 'ffmpegPath', 'ffprobePath'] as const).map((k) => (
        <div key={k} className={css.srow}>
          <span className={css.skey}>{t(`key.${k}` as VideoStudioKey)}</span>
          <DraftInput id={`vs-global-${k}`} value={g[k]} onCommit={(s) => void set({ [k]: s.trim() })} />
        </div>
      ))}
      <div className={css.sect}>{t('settings.toolchain')}</div>
      <div className={css.srow}><span className={css.skey}>ffmpeg</span><span className={css.meta}>{o.toolchain.ffmpeg ?? t('settings.missing')}</span><span className={css.src}>{o.toolchain.burnSubtitles ? t('settings.burnYes') : t('settings.burnNo')}</span></div>
      <div className={css.srow}><span className={css.skey}>ffprobe</span><span className={css.meta}>{o.toolchain.ffprobe ?? t('settings.missing')}</span></div>
      <div className={css.sect}>{t('settings.models')}</div>
      <div className={css.srow}>
        <span className={css.skey}>{t('settings.modelSource')}</span>
        <select className={css.select} value={g.modelSource} aria-label={t('settings.modelSource')} onChange={(e) => void set({ modelSource: e.target.value })}>
          <option value="auto">{t('settings.modelSourceAuto')}</option>
          <option value="huggingface">Hugging Face</option>
          <option value="hf-mirror">{t('settings.modelSourceMirror')}</option>
        </select>
      </div>
      {!o.engine && <div className={css.meta}>{t('warn.noEngine')}</div>}
      <ModelList t={t} models={o.models} />
      {o.models.some((m) => m.state === 'missing' || m.state === 'failed') && (
        <div className={css.actions}><button type="button" className={css.btn} onClick={() => value(p.downloadModels()).then(onChanged, report)}>{t('warn.modelsDownload')}</button></div>
      )}
    </>
  )
}

function ModelList({ t, models }: { t: T; models: ModelStatus[] }): ReactNode {
  return (
    <>
      {models.map((m) => (
        <div key={m.id} className={css.model}>
          <span className={css.rowMain}><b>{m.label}</b>{m.error && <small>{m.error}</small>}</span>
          <span className={css.meta}>{Math.round(m.bytes / 1e6)} MB</span>
          <span className={css.src} data-state={m.state}>
            {m.state === 'downloading'
              ? t('model.downloading', { percent: String(Math.round(m.progress * 100)) })
              : m.partial
                ? `${t(`model.${m.state}` as VideoStudioKey)} · ${t('model.partial', { percent: String(Math.round((m.partial / m.bytes) * 100)) })}`
                : t(`model.${m.state}` as VideoStudioKey)}
          </span>
        </div>
      ))}
    </>
  )
}

function Notice({ text, onClose }: { text: string; onClose: () => void }): ReactNode {
  return (
    <div className={css.error} role="alert">
      <span>{text}</span>
      <button type="button" className={css.iconBtn} onClick={onClose} aria-label="×">×</button>
    </div>
  )
}
