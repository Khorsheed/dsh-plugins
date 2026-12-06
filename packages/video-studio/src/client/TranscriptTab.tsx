/**
 * 文稿 tab: the transcript is the editing surface. A sticky player plays the
 * edit as it will sound (or the original); the paragraph and word being heard
 * are highlighted and followed. Click a phrase to cut/restore it, select any
 * words to cut or correct them, find a keyword to cut or replace every hit.
 * Model cuts and the user's cuts are drawn differently.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChipRow } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { holdInteraction } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { displayTokens, findOccurrences } from '../core/text.ts'
import { formatClock, isRemoved, keptRanges, removedRanges, toOutputTime, toReferenceTime, type Range } from '../core/timeline.ts'
import type { Edit, Project, ProjectView, Segment, Speaker, Token } from '../types.ts'
import type { RemoteResult, VideoPaneProps } from './contract.ts'
import { IconListPenOutlineMedium, IconPlayOutlineMedium } from './icons.tsx'
import { IconCut, IconRestore } from './icons-local.tsx'
import type { VideoStudioKey } from './locales.ts'
import { TranscriptPlayer } from './player.ts'
import css from './VideoPane.module.css'

type T = VideoPaneProps['t']
type Act = (fn: () => Promise<RemoteResult<ProjectView>>) => Promise<void>

type Filter = 'all' | 'pending' | 'user' | 'agent'
type Mode = 'edited' | 'original'
type View = 'final' | 'source'
const PAGE = 60
const EPS = 1e-3

async function value<V>(answer: Promise<RemoteResult<V>>): Promise<V> {
  const result = await answer
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

interface Phrase {
  tokens: Token[]
  start: number
  end: number
}

function phrasesOf(tokens: readonly Token[]): Phrase[] {
  const out: Phrase[] = []
  let cur: Token[] = []
  const flush = () => {
    const first = cur[0]
    const last = cur[cur.length - 1]
    if (first && last) out.push({ tokens: cur, start: first.start, end: last.end })
    cur = []
  }
  for (const tok of tokens) {
    cur.push(tok)
    if (/[，。？！、,.?!；;]/u.test(tok.text)) flush()
  }
  flush()
  return out
}

function speakerLabel(t: T, project: Project, sp: Speaker | undefined): string {
  if (!sp) return '?'
  return sp.name || t('speakers.unnamed', { n: String(project.speakers.indexOf(sp) + 1) })
}

interface Selection {
  start: number
  end: number
  text: string
}

export function TranscriptTab({ p, v, act, report }: { p: VideoPaneProps; v: ProjectView; act: Act; report: (e: unknown) => void }): ReactNode {
  const { t } = p
  const project = v.project
  const [view, setView] = useState<View>('final')
  const [filter, setFilter] = useState<Filter>('all')
  const [undo, setUndo] = useState<{ start: number; end: number; text: string } | null>(null)
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [mode, setMode] = useState<Mode>('edited')
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState(0)
  const [follow, setFollow] = useState(true)
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [hitIndex, setHitIndex] = useState(0)
  const [focusTick, setFocusTick] = useState(0)
  const [sel, setSel] = useState<Selection | null>(null)
  const [selPos, setSelPos] = useState<{ x: number; y: number; below: boolean } | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const sentinel = useRef<HTMLDivElement | null>(null)
  const bubbleRef = useRef<HTMLDivElement | null>(null)
  const replaceRef = useRef<HTMLInputElement | null>(null)

  const edits = project.edits
  const removed = useMemo(() => removedRanges(v.durationSec, edits), [v.durationSec, edits])
  const kept = useMemo(() => keptRanges(v.durationSec, edits), [v.durationSec, edits])
  const proposed = useMemo(() => edits.filter((e) => e.state === 'proposed'), [edits])
  const appliedCuts = useMemo(() => edits.filter((e) => e.state === 'applied' && (e.kind === 'cut' || e.kind === 'shorten')), [edits])
  const speakers = useMemo(() => new Map(project.speakers.map((s) => [s.id, s])), [project.speakers])
  // legs of a continuous recording: joint-axis times where a new leg starts
  const seams = useMemo(() => (project.referenceParts ?? []).slice(1).map((pt) => pt.startSec), [project.referenceParts])
  const groups = useMemo(() => project.groups.filter((g) => proposed.some((e) => e.group === g.id)), [project.groups, proposed])
  // A destination named a proposal group: bring it into view once it is here
  // (the poll may land the group after the tab opens), once per ask.
  const focus = p.useStore((s) => s.focus)
  const focusedAsk = useRef(0)
  const groupNodes = useRef(new Map<string, HTMLDivElement>())
  const [flashGroup, setFlashGroup] = useState<string | null>(null)
  useEffect(() => {
    if (focus === null || focusedAsk.current >= focus.n || !groups.some((g) => g.id === focus.groupId)) return
    focusedAsk.current = focus.n
    groupNodes.current.get(focus.groupId)?.scrollIntoView?.({ block: 'nearest' })
    setFlashGroup(focus.groupId)
    const timer = setTimeout(() => setFlashGroup(null), 1200)
    return () => clearTimeout(timer)
  }, [focus, groups])
  const hits = useMemo(() => (finding ? findOccurrences(project.transcript, edits, query, { includeRemoved: view === 'source' }) : []), [finding, project.transcript, edits, query, view])

  // ── player ──
  const player = useMemo(() => new TranscriptPlayer(
    (start, duration) => value(p.audioChunk({ projectId: project.id, start, duration })),
    () => setPlaying(false),
  ), [project.id])
  useEffect(() => () => player.dispose(), [player])
  useEffect(() => playing ? holdInteraction() : undefined, [playing])
  useEffect(() => {
    player.setRanges(mode === 'edited' ? kept : [{ start: 0, end: v.durationSec }])
  }, [player, mode, kept, v.durationSec])
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = 0
    const tick = (ts: number) => {
      if (ts - last > 120) {
        last = ts
        setNow(player.currentRef())
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, player])
  const playFrom = (ref: number) => {
    player.play(ref)
    setNow(ref)
    setPlaying(true)
  }
  const toggle = () => {
    if (player.isPlaying) {
      player.pause()
      setPlaying(false)
    } else playFrom(now >= v.durationSec - 0.1 ? 0 : now)
  }

  // ── filtering / paging ──
  const cutsBy = (origin: 'user' | 'agent') => appliedCuts.filter((e) => e.origin === origin)
  const touches = (seg: Segment, list: readonly { start: number; end: number }[]) => list.some((r) => r.start < seg.end && r.end > seg.start)
  const segs = project.transcript.filter((s) =>
    filter === 'all' ? true
      : filter === 'pending' ? touches(s, proposed)
        : touches(s, cutsBy(filter)))
    .filter((s) => view === 'source' || s.tokens.some((tk) => !isRemoved(tk.start, tk.end, removed)))
  const activeIndex = segs.findIndex((s) => now >= s.start && now < s.end)
  const activeId = activeIndex >= 0 ? segs[activeIndex]!.id : null

  // follow: make sure the active paragraph is rendered, then centre it
  useEffect(() => {
    if (!playing || !follow || activeIndex < 0) return
    if (activeIndex >= limit) {
      setLimit(activeIndex + PAGE)
      return
    }
    listRef.current?.querySelector(`[data-seg="${activeId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [activeId, playing, follow, limit])

  // auto-load more as the end of the list scrolls into view
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setLimit((n) => n + PAGE)
    }, { rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [segs.length > limit])

  // ── selection ──
  const readSelection = () => {
    const s = window.getSelection()
    const root = listRef.current
    if (!s || !root) return
    if (s.isCollapsed) {
      clearSel()
      return
    }
    let start = Infinity
    let end = -Infinity
    let text = ''
    root.querySelectorAll<HTMLElement>('[data-s]').forEach((el) => {
      if (!s.containsNode(el, true)) return
      start = Math.min(start, Number(el.dataset.s))
      end = Math.max(end, Number(el.dataset.e))
      text += el.textContent ?? ''
    })
    if (Number.isFinite(start) && end > start) {
      setSel({ start, end, text })
      const r = s.getRangeAt(0).getBoundingClientRect()
      const lr = root.getBoundingClientRect()
      const x = Math.min(Math.max(r.left + r.width / 2 - lr.left, 78), lr.width - 78)
      const y = (r.top < 160 ? r.bottom + 8 : r.top - 10) - lr.top
      setSelPos({ x, y, below: r.top < 160 })
    }
  }
  const clearSel = () => {
    setSel(null)
    setSelPos(null)
    window.getSelection()?.removeAllRanges()
  }

  /** Cut from the clean view: the text vanishes, so offer a way back. */
  const cutWithUndo = (start: number, end: number, text: string) => {
    void act(() => p.setCut({ projectId: project.id, start, end, cut: true }))
    if (undoTimer.current) clearTimeout(undoTimer.current)
    setUndo({ start, end, text })
    undoTimer.current = setTimeout(() => setUndo(null), 6000)
  }
  const undoCut = () => {
    if (!undo) return
    if (undoTimer.current) clearTimeout(undoTimer.current)
    void act(() => p.setCut({ projectId: project.id, start: undo.start, end: undo.end, cut: false }))
    setUndo(null)
  }

  // ── find bar: hit navigation ──
  const current = hits.length ? Math.min(hitIndex, hits.length - 1) : 0
  const currentHit = finding && hits.length ? (hits[current] ?? null) : null
  const step = (d: 1 | -1) => {
    if (hits.length) setHitIndex((current + d + hits.length) % hits.length)
  }
  /** Replace only the current hit; the list recomputes, the index stays = next hit. */
  const replaceOne = () => {
    if (!currentHit) return
    void act(() => p.fixText({ projectId: project.id, start: currentHit.start, end: currentHit.end, text: replacement }))
  }
  /** 「改字…」: hand the selection to the find bar, aimed at the very occurrence selected. */
  const startFix = () => {
    if (!sel) return
    const all = findOccurrences(project.transcript, edits, sel.text, { includeRemoved: view === 'source' })
    const at = all.findIndex((h) => h.start < sel.end && h.end > sel.start)
    setFinding(true)
    setQuery(sel.text)
    setReplacement(sel.text)
    setHitIndex(at >= 0 ? at : 0)
    setFocusTick((n) => n + 1)
    clearSel()
  }

  // a 「改字…」 jump focuses the replacement box with its text selected
  useEffect(() => {
    if (!finding || !focusTick) return
    replaceRef.current?.focus()
    replaceRef.current?.select()
  }, [finding, focusTick])
  // the menu closes on any click outside it
  useEffect(() => {
    if (!sel) return
    const away = (e: MouseEvent) => {
      if (bubbleRef.current && e.target instanceof Node && !bubbleRef.current.contains(e.target)) clearSel()
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [sel])
  // bring the current hit into view — once per (query, index, hit), not per render
  const jumpedTo = useRef('')
  useEffect(() => {
    if (!currentHit) {
      jumpedTo.current = ''
      return
    }
    const segIndex = segs.findIndex((s) => s.id === currentHit.segmentId)
    if (segIndex < 0) return // filtered out of the rendered list
    if (segIndex >= limit) {
      setLimit(segIndex + PAGE)
      return // the effect re-runs once the rows exist
    }
    const key = `${query} | ${current} | ${currentHit.segmentId} | ${currentHit.start}`
    if (jumpedTo.current === key) return
    jumpedTo.current = key
    listRef.current?.querySelector(`[data-seg="${currentHit.segmentId}"]`)?.scrollIntoView({ block: 'center' })
  })

  /** 「AI 帮改」: prime the session's composer with a proofread/polish brief (never sends). */
  const assist = async () => {
    const text = t('transcript.assistPrompt', { name: project.name, duration: formatClock(v.durationSec), output: formatClock(v.outputSec) })
    if (p.primeConversation(text)) {
      report(t('transcript.assistPrimed'))
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      report(t('transcript.assistCopied'))
    } catch {
      report(t('transcript.assistFailed'))
    }
  }

  if (!project.transcript.length) return <div className={css.empty}>{t('transcript.empty')}</div>

  const userCount = project.transcript.filter((s) => touches(s, cutsBy('user'))).length
  const agentCount = project.transcript.filter((s) => touches(s, cutsBy('agent'))).length
  const pendingCount = project.transcript.filter((s) => touches(s, proposed)).length
  const outNow = mode === 'edited' ? toOutputTime(now, removed) : now
  const outTotal = mode === 'edited' ? v.outputSec : v.durationSec

  return (
    <>
      <div className={css.actions}>
        <span className={css.seg}>
          <button type="button" data-on={view === 'final'} onClick={() => setView('final')}>{t('transcript.viewFinal')}</button>
          <button type="button" data-on={view === 'source'} onClick={() => setView('source')}>{t('transcript.viewSource')}</button>
        </span>
        <span className={css.stats}>{t('transcript.stats', { duration: formatClock(v.durationSec), output: formatClock(v.outputSec) })}</span>
        <button type="button" className={css.btn} aria-pressed={finding} onClick={() => setFinding((f) => !f)}>{t('find.toggle')}</button>
        <button type="button" className={css.btn} onClick={() => void act(() => p.scan(project.id))}>{t('transcript.scan')}</button>
        <button type="button" className={css.btn} onClick={() => void assist()}>{t('transcript.assist')}</button>
      </div>

      {finding && (
        <div className={css.findBar}>
          <div className={css.findRow}>
            <input id="vs-find" className={css.inlineInput} value={query} placeholder={t('find.placeholder')} autoFocus
              onChange={(e) => { setQuery(e.target.value); setHitIndex(0) }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) } else if (e.key === 'Escape') setFinding(false) }} />
            <span className={css.muted}>{query.trim() ? (hits.length ? t('find.position', { index: String(current + 1), count: String(hits.length) }) : t('find.count', { count: '0' })) : ''}</span>
            <button type="button" className={css.btn} disabled={!hits.length} title={t('find.prev')} aria-label={t('find.prev')} onClick={() => step(-1)}>↑</button>
            <button type="button" className={css.btn} disabled={!hits.length} title={t('find.next')} aria-label={t('find.next')} onClick={() => step(1)}>↓</button>
            <button type="button" className={css.danger} disabled={!hits.length} onClick={() => void act(() => p.cutMatches({ projectId: project.id, needle: query }))}>{t('find.cutAll')}</button>
            <button type="button" className={css.btn} title={t('find.close')} aria-label={t('find.close')} onClick={() => setFinding(false)}>×</button>
          </div>
          <div className={css.findRow}>
            <input id="vs-replace" ref={replaceRef} className={css.inlineInput} value={replacement} placeholder={t('find.replacePlaceholder')}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(1) } else if (e.key === 'Escape') setFinding(false) }} />
            <button type="button" className={css.btn} disabled={!query.trim() || !hits.length} onClick={replaceOne}>{t('find.replaceOne')}</button>
            <button type="button" className={css.btn} disabled={!query.trim() || !hits.length}
              onClick={() => void act(() => p.replaceAll({ projectId: project.id, from: query, to: replacement }))}>{t('find.replaceAll')}</button>
          </div>
        </div>
      )}

      {groups.map((g) => {
        const items = proposed.filter((e) => e.group === g.id)
        const saved = items.reduce((a, e) => a + (e.kind === 'shorten' ? Math.max(0, e.end - e.start - (e.value ?? 0)) : e.kind === 'cut' ? e.end - e.start : 0), 0)
        return (
          <div
            key={g.id}
            ref={(node) => { if (node === null) groupNodes.current.delete(g.id); else groupNodes.current.set(g.id, node) }}
            className={css.prop}
            data-group={g.id}
            data-flash={flashGroup === g.id || undefined}
          >
            <div className={css.propHead}>{g.title}</div>
            <div className={css.actions}>
              <span className={css.muted}>{saved > 0 ? t('proposal.items', { count: String(items.length), saved: formatClock(saved) }) : t('proposal.textItems', { count: String(items.length) })}</span>
              <button type="button" className={css.btn} onClick={() => void act(() => p.decide({ projectId: project.id, groupId: g.id, state: 'rejected' }))}>✗ {t('action.reject')}</button>
              <button type="button" className={css.primary} onClick={() => void act(() => p.decide({ projectId: project.id, groupId: g.id, state: 'applied' }))}>✓ {t('action.accept')}</button>
            </div>
          </div>
        )
      })}

      {view === 'source' && (
      <ChipRow
        label={t('tabs.transcript')}
        value={filter}
        onSelect={(id: Filter) => { setFilter(id); setLimit(PAGE) }}
        chips={[
          { id: 'all', label: t('transcript.filterAll') },
          { id: 'pending', label: t('transcript.filterPending'), count: pendingCount },
          { id: 'user', label: t('transcript.filterUser'), count: userCount },
          { id: 'agent', label: t('transcript.filterAgent'), count: agentCount },
        ]}
      />
      )}
      {view === 'source' && (
      <div className={css.legend}>
        <span><i className={css.swUser} />{t('legend.user')}</span>
        <span><i className={css.swAgent} />{t('legend.agent')}</span>
        <span><i className={css.swProp} />{t('legend.proposed')}</span>
        <span className={css.muted}>{t('transcript.hint')}</span>
      </div>
      )}

      <div ref={listRef} className={css.list} onMouseUp={readSelection}>
        {segs.slice(0, limit).map((seg, i, arr) => {
          const prev = arr[i - 1]
          const seam = seams.find((t) => t < seg.end + EPS && (!prev || prev.end <= t + EPS))
          return (
            <Fragment key={seg.id}>
              {seam !== undefined && <div className={css.seam}><span>{t('transcript.seam', { n: String(seams.indexOf(seam) + 2) })}</span></div>}
              <Paragraph t={t} view={view} project={project} seg={seg} sp={speakers.get(seg.speakerId)} removed={removed} appliedCuts={appliedCuts}
                proposed={proposed} hits={hits} currentHit={currentHit} now={now} active={seg.id === activeId} playing={playing} edits={edits}
                onCut={(start, end, cut) => void act(() => p.setCut({ projectId: project.id, start, end, cut }))}
                onPlay={(at) => playFrom(at)}
                onReassign={(speakerId) => void act(() => p.reassignSegment({ projectId: project.id, segmentId: seg.id, speakerId }))} />
            </Fragment>
          )
        })}
        {segs.length > limit && <div ref={sentinel} className={css.muted}>{t('state.loading')}</div>}
        {sel && selPos && (
          <div ref={bubbleRef} className={css.bubble} role="menu" style={{ left: selPos.x, top: selPos.y }} data-below={selPos.below || undefined}
            onMouseDown={(e) => e.preventDefault()}>
            <button type="button" className={css.bubbleItem} onClick={() => { playFrom(sel.start); clearSel() }}><IconPlayOutlineMedium size={14} />{t('player.fromHere')}</button>
            <button type="button" className={css.bubbleItem} onClick={() => { if (view === 'final') cutWithUndo(sel.start, sel.end, sel.text); else void act(() => p.setCut({ projectId: project.id, start: sel.start, end: sel.end, cut: true })); clearSel() }}><IconCut size={14} />{t('select.cut')}</button>
            {removed.some((r) => r.start < sel.end && r.end > sel.start) && (
              <button type="button" className={css.bubbleItem} onClick={() => { void act(() => p.setCut({ projectId: project.id, start: sel.start, end: sel.end, cut: false })); clearSel() }}><IconRestore size={14} />{t('select.restore')}</button>
            )}
            <button type="button" className={css.bubbleItem} title={t('select.fixHint')} onClick={startFix}><IconListPenOutlineMedium size={14} />{t('select.fix')}</button>
          </div>
        )}
      </div>

      {undo && (
        <div className={css.undoBar}>
          <span className={css.muted}>{t('undo.cut', { sec: (undo.end - undo.start).toFixed(1) })}「{undo.text.length > 12 ? `${undo.text.slice(0, 12)}…` : undo.text}」</span>
          <button type="button" className={css.btn} onClick={undoCut}>{t('action.undo')}</button>
        </div>
      )}

      <div className={css.playerBar}>
        <button type="button" className={css.playBtn} aria-label={playing ? t('action.stop') : t('action.play')} onClick={toggle}>{playing ? '❚❚' : '▶'}</button>
        <span className={css.seg}>
          <button type="button" data-on={mode === 'edited'} onClick={() => setMode('edited')}>{t('player.edited')}</button>
          <button type="button" data-on={mode === 'original'} onClick={() => setMode('original')}>{t('player.original')}</button>
        </span>
        <input id="vs-scrub" className={css.scrub} type="range" min={0} max={Math.max(1, outTotal)} step={0.1} value={Math.min(outNow, outTotal)} aria-label={t('player.position')}
          onChange={(e) => {
            const out = Number(e.target.value)
            const ref = mode === 'edited' ? toReferenceTime(out, removed) : out
            setNow(ref)
            player.seek(ref)
          }} />
        <span className={css.time}>{formatClock(outNow)} / {formatClock(outTotal)}</span>
        <label className={css.check}><input id="vs-follow" type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />{t('player.follow')}</label>
      </div>
    </>
  )
}

function Paragraph({ t, view, project, seg, sp, removed, appliedCuts, proposed, hits, currentHit, now, active, playing, edits, onCut, onPlay, onReassign }: {
  t: T; view: View; project: Project; seg: Segment; sp: Speaker | undefined; removed: Range[]; appliedCuts: Edit[]; proposed: Edit[]
  hits: { start: number; end: number }[]; currentHit: { start: number; end: number } | null; now: number; active: boolean; playing: boolean; edits: Edit[]
  onCut: (start: number, end: number, cut: boolean) => void; onPlay: (at: number) => void; onReassign: (speakerId: string) => void
}): ReactNode {
  const [menu, setMenu] = useState(false)
  const allTokens = useMemo(() => displayTokens(seg, edits), [seg, edits])
  // the clean view renders the episode as it ships: applied cuts are gone
  const tokens = useMemo(() => (view === 'final' ? allTokens.filter((tok) => !isRemoved(tok.start, tok.end, removed)) : allTokens), [view, allTokens, removed])
  const phrases = useMemo(() => phrasesOf(tokens), [tokens])
  const cutBy = (tok: Token): Edit | undefined => appliedCuts.find((e) => e.start <= tok.start + EPS && e.end >= tok.end - EPS && tok.end - tok.start > EPS)
  const inProposal = (tok: Token) => proposed.find((x) => x.kind === 'cut' && x.start <= tok.start + EPS && x.end >= tok.end - EPS && tok.end - tok.start > EPS)
  const isHit = (tok: Token) => hits.some((h) => h.start <= tok.start + EPS && h.end >= tok.end - EPS)
  const isCurrent = (tok: Token) => currentHit != null && currentHit.start <= tok.start + EPS && currentHit.end >= tok.end - EPS
  const fixed = (tok: Token) => edits.some((e) => e.kind === 'text' && e.state === 'applied' && Math.abs(e.start - tok.start) < EPS && Math.abs(e.end - tok.end) < EPS)
  const pieces: ReactNode[] = []
  phrases.forEach((ph, i) => {
    const prev = phrases[i - 1]
    if (prev) {
      const gap = ph.start - prev.end
      const shorten = edits.find((x) => x.kind === 'shorten' && x.state !== 'rejected' && x.start <= prev.end + EPS && x.end >= ph.start - EPS)
      if (view === 'source' && (gap >= 1 || shorten)) pieces.push(<span key={`g${i}`} className={css.pause} data-proposed={shorten?.state === 'proposed'}>{t('transcript.pause', { sec: gap.toFixed(1) })}{shorten ? ` → ${(shorten.value ?? 0).toFixed(1)}` : ''}</span>)
    }
    const whole = isRemoved(ph.start, ph.end, removed)
    pieces.push(
      <span key={i} className={css.phrase} role="button" tabIndex={0}
        onClick={() => {
          // a drag-selection is handled by the selection bubble, not as a click
          if (window.getSelection()?.isCollapsed === false) return
          if (view === 'final') onPlay(ph.start)
          else onCut(ph.start, ph.end, !whole)
        }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (view === 'final') onPlay(ph.start); else onCut(ph.start, ph.end, !whole) } }}>
        {ph.tokens.map((tok, k) => {
          const cut = cutBy(tok)
          const prop = inProposal(tok)
          const nowTok = active && now >= tok.start && now < tok.end
          return (
            <span key={k} className={css.tok} data-s={tok.start} data-e={tok.end}
              data-cut={cut ? cut.origin : undefined} data-proposed={prop ? true : undefined} data-hit={isHit(tok) || undefined}
              data-hit-current={isCurrent(tok) || undefined}
              data-now={nowTok || undefined} data-fixed={fixed(tok) || undefined}
              title={cut?.reason ?? prop?.reason ?? (fixed(tok) ? t('select.fixedFrom', { from: edits.find((e) => e.kind === 'text' && e.state === 'applied' && Math.abs(e.start - tok.start) < EPS)?.from ?? '' }) : undefined)}>{tok.text}</span>
          )
        })}
      </span>,
    )
  })
  const lastEnd = seg.tokens[seg.tokens.length - 1]?.end ?? seg.end
  const tail = view === 'source' ? edits.find((x) => x.kind === 'shorten' && x.state !== 'rejected' && Math.abs(x.start - lastEnd) < 0.05) : undefined
  if (tail) pieces.push(<span key="tail" className={css.pause} data-proposed={tail.state === 'proposed'}>{t('transcript.pause', { sec: (tail.end - tail.start).toFixed(1) })} → {(tail.value ?? 0).toFixed(1)}</span>)
  return (
    <div className={css.para} data-seg={seg.id} data-active={active || undefined} data-playing={(active && playing) || undefined}>
      <div className={css.who}>
        <button type="button" className={`${css.whoName} ${css[`sp_${sp?.color ?? 's1'}`] ?? ''}`} onClick={() => setMenu((m) => !m)} aria-expanded={menu} title={t('transcript.reassign')}>{speakerLabel(t, project, sp)}</button>
        <span className={css.whoMeta}>
          <button type="button" className={css.timeBtn} onClick={() => onPlay(seg.start)} title={t('player.fromHere')}>{formatClock(view === 'final' ? toOutputTime(seg.start, removed) : seg.start)} ▶</button>
        </span>
        {menu && (
          <select id={`vs-reassign-${seg.id}`} className={css.select} value={seg.speakerId} aria-label={t('transcript.reassign')}
            onChange={(e) => { setMenu(false); onReassign(e.target.value) }}>
            {project.speakers.map((x) => <option key={x.id} value={x.id}>{speakerLabel(t, project, x)}</option>)}
          </select>
        )}
      </div>
      <div className={css.line}>{pieces}</div>
    </div>
  )
}

export type { VideoStudioKey }
