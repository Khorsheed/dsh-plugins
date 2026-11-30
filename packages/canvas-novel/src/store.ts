/**
 * The canvas-novel's service core (`ctx.canvasNovel`). A work is a canvas
 * whose genre is `novel`: the engine keeps no registry and no focus of its
 * own. Title and workspace are read off the board per call (the canvas
 * service is probed — without it there are no works), and a session's work
 * is the canvas it is bound to (the canvas binding chip).
 *
 * The board's cards are the single source of truth for what gets injected
 * into writing: characters, world rules, principles and foreshadows are
 * cards in the genre's role categories, written through the canvas service
 * (`putCard` / `proposeCard` / `patchCard`) and never copied. The engine's
 * own state lives under `$DSH_HOME/state/novel/<canvasId>/`: the sidecar
 * (`annotations.json` — per-work refs and the audit notes, keyed by card id),
 * the chapter index, the pending queue and the three journals.
 *
 * That state root is deployment-level state, NOT a session workspace, and the
 * fence reflects that — the canvas store's exact pattern: the CALLING session
 * — when a gesture carries one — resolves the MODE (a read-only deployment
 * stays read-only) and lends its id to the write, while the writable boundary
 * re-roots at the plugin's own state dir. A caller WITHOUT a session (a
 * host-side consumer with no conversation) resolves the DEPLOYMENT DEFAULT
 * mode with no session id — the fence is never skipped, and a policy home
 * that cannot resolve session-less refuses the write coded instead of letting
 * it through unfenced. Every document write goes through the mounted `ctx.fs`
 * under a version guard (read → apply → replaceIfVersion, one stale retry);
 * the JSONL journals append by guarded read-concat-write, so a lost race
 * retries instead of clobbering (ctx.fs has no append verb; bare node:fs is
 * never used for state).
 *
 * Disposal is terminal: once the instance is disposed (explicitly, or by the
 * borrowed Context's own teardown), every public verb refuses with
 * {@link NovelDisposedError}; a rebuild over the same state root is a new
 * instance's business.
 *
 * @module @khorsheed/dsh-canvas-novel
 */
import { basename, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-working-directory'
import { FsError, FsVersion, type FsTarget } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy'
import type { Session } from '@deepseek-ai/dsh-session'
import { planWords, renderExtractBrief, workingRulesOf, type BriefData, type CharacterMind } from './brief.ts'
import { BELIEF_SOURCES, emptyIdeas, normalizeIdeas, normalizeMindEntry, type Idea, type IdeasDoc, type MindEntry } from './ideas.ts'
import {
  emptyTimeline, FUTURE_SOURCES, isFuture, normalizeEvent, normalizeTimeline, orderAfter, orderBackstory, orderBefore, recall, tierReason,
  type Candidate, type EventPrecondition, type RecallPins, type StoryEvent, type TimelineDoc,
} from './timeline.ts'
import { normalizeOrganizePlan, organizeTargetOf, renderOrganizePlan, type OrganizeCreate, type OrganizeMove, type OrganizePlan } from './organize.ts'
import { settingNameKey, suspectedSettingDuplicate } from './settings.ts'
import {
  canvasBoardOf, fieldDefsOf, LEGACY_WORLD_SEED, NOVEL_GENRE, NOVEL_ROLES, SETTING_SORT_KEYS, SETTING_SORTS, settingSortOf, sortOfWorldKind, WORLD_KINDS,
  type SettingSort,
  type CanvasBoardSlice, type NovelBoardMutation, type NovelBoardView, type NovelCardSource, type NovelCardView,
  type NovelFieldValue,
} from './genre.ts'
import {
  bodyFingerprint, chapterFileName, chapterIdentity, cleanNumber, cleanText, deriveForeshadowState, effectiveChapterPhase, isOverdue, laterForeshadowState, linesOf, MENTION_TO_STATE,
  normalizeAnnotations, normalizeChapter, normalizeHistoryEntry, PLOT_FIELDS, plotDiff, plotOf, normalizePendingItem, normalizePlan, normalizeWorkId, NOVEL_GENRE_ID,
  nextMilestoneOf, normalizeRelationEntry, OP_TO_MENTION, parseRef, PTS_PER_LEVEL, MAX_RELATION_DELTA, readRelationStage,
  refGroupOf, refOf, relationEventOf, relationMove, typeChangeOf, relationProgress, relationTypeOf, stageNameOf, RELATION_TYPES,
  isOptionalPending, type Annotations, type NovelRecentResult, type RecentNote, type CardNote, type ChapterPlan, type ChapterRecord, type ChapterRow, type ChapterTable, type CharacterView, type Confidence,
  type CurrentState, type EffectiveChapterPhase, type HistoryChange, type HistoryEntry, type HistorySource, type EntryRole, type ExperienceEntry, type ExtractPayload,
  type ForeshadowView, type ImportDrop, type ImportReport, type LedgerResult, type MentionEntry, type NovelError, type NovelMindCorrectRequest,
  type PendingItem, type PendingKind, type PendingPayload, type PendingTable, type RefGroup, type RelationEntry, type RelationEvent,
  type RelationType, type RelationView, type RuleView, type StoryAppearance, type StoryCard, type StoryCharacter, type StoryForeshadow,
  type StoryLogResult, type StoryRelation, type WorkMeta, type WriteChapterRequest,
  emptyOutline, normalizeOutline, normalizeSheet, normalizeSketches, normalizeVolumes, parseReveal, parseVolumeToken, revealText,
  type OutlineDoc, type OutlineProposal, type OutlineSheet, type OutlineVolume,
} from './types.ts'
import { changedPlanFields, type PlanField } from './text-forms.ts'
import { buildGraph, deleteImpact, type BookGraph, type DeleteImpact, type GraphInput } from './graph.ts'
import { ackNodes, alignChanges, ALIGN_VERSION, baselineOf, fingerprint, normalizeAlign, type AlignAuto, type AlignDoc, type AlignItem, type NodeNow } from './align.ts'
import {
  activeChapterFeedback, chapterFeedbackBatches, chapterFeedbackSubmissionMatches, emptyChapterFeedback, formatChapterFeedbackRequest, hasChapterFeedbackDirectWrite, normalizeChapterFeedback,
  MAX_FEEDBACK_QUOTE, MAX_FEEDBACK_TEXT,
  type ChapterFeedbackBatch, type ChapterFeedbackDoc, type ChapterFeedbackIdea, type ChapterFeedbackPrepareResult, type ChapterFeedbackResult,
} from './chapter-feedback.ts'
import {
  chapterTombstone, deletionOperationSize, deletedChapterNumbers, feedbackWithoutChapters, finishDeletionChapters,
  ideasWithoutChapters, journalRecordIsChapterOwned, normalizeDeletionOperation, pendingWithoutChapters, restoredChapterRecord, timelineWithoutChapters,
  type ChapterDeletionOperation, type ChapterDeletionSnapshot,
} from './chapter-deletion.ts'

/** The package's npm name, stamped on store errors. */
const PACKAGE_NAME = '@khorsheed/dsh-canvas-novel'
const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000

/** The state directory name under `$DSH_HOME/state`. */
export const NOVEL_STATE_DIR_NAME = 'novel'

/** Per-work file names, under `<stateRoot>/<canvasId>/`. */
export const WORK_FILES = {
  annotations: 'annotations.json',
  experiences: 'experiences.jsonl',
  mentions: 'mentions.jsonl',
  relations: 'relations.jsonl',
  history: 'history.jsonl',
  chapters: 'chapters.json',
  pending: 'pending.json',
  outline: 'outline.json',
  organize: 'organize.json',
  timeline: 'timeline.json',
  ideas: 'ideas.json',
  minds: 'minds.jsonl',
  align: 'align.json',
  chapterFeedback: 'chapter-feedback.json',
  deletions: 'deletions',
} as const

/**
 * Resolve the novel state root (the canvas/datasets precedent): an explicit
 * value wins, then `$DSH_HOME/state/novel`, then `<cwd>/.dsh-novel`.
 * @param configured - plugin-provided override, or ''/undefined.
 * @returns the state root directory.
 */
export function resolveNovelStateRoot(configured: string | undefined): string {
  if (configured !== undefined && configured !== '') return configured
  const home = process.env.DSH_HOME
  if (home !== undefined && home !== '') return join(home, 'state', NOVEL_STATE_DIR_NAME)
  return join(process.cwd(), '.dsh-novel')
}

/** Map one thrown fs value onto the store's failure codes. */
export function novelErrorOf(error: unknown): NovelError {
  if (error instanceof FsError) {
    if (error.code === 'FS_STALE_VERSION' || error.code === 'FS_NOT_OBSERVED') return 'stale'
    if (error.code === 'FS_SANDBOX_DENIED') return 'denied'
    if (error.code === 'FS_NOT_FOUND') return 'missing'
  }
  return 'io'
}

/** Map one canvas failure code onto the store's (the two vocabularies share their common codes). */
/**
 * The seq of the session's newest user message, read from its event log
 * (structurally: a host line without `snapshotEvents` yields undefined, and
 * the confirm gate then stays open as before).
 */
export function latestUserSeq(session: unknown): number | undefined {
  try {
    const events = (session as { snapshotEvents?: () => readonly { readonly type: string; readonly seq?: number }[] } | undefined)?.snapshotEvents?.()
    if (events === undefined) return undefined
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]!
      if (event.type === 'user/message' && typeof event.seq === 'number') return event.seq
    }
    return 0
  } catch {
    return undefined
  }
}

function canvasErrorOf(error: string): NovelError {
  return error === 'invalid-name' || error === 'missing' || error === 'stale' || error === 'denied' ? error : 'io'
}

/** Plugin config for the novel service; every key is optional. */
export interface NovelConfig {
  /** State root override (defaults to `$DSH_HOME/state/novel`). */
  stateRoot?: string
}

/** One document read: the data plus the freshness token, or which way it failed. */
type DocumentRead<T> = { readonly data: T; readonly version: string } | 'missing' | 'corrupt'

/** One mutation's receipt. */
type Mutation<T> = { readonly ok: true; readonly data: T; readonly created: boolean } | { readonly ok: false; readonly error: NovelError }

/** A mention's evidence grep: exact substring first, then a whitespace-tolerant pass (line wraps are not fabrication). Quote marks around the whole quote are the model's, not the text's. */
export function evidenceInBody(body: string, evidence: string | undefined): boolean {
  if (evidence === undefined) return false
  const needle = evidence.trim().replace(/^[「『“"]+|[」』”"]+$/g, '').trim()
  if (needle.length === 0) return false
  if (body.includes(needle)) return true
  const squash = (text: string): string => text.replace(/\s+/g, ' ')
  return squash(body).includes(squash(needle))
}

/** The longest evidence quote the import reads; the material pack asks for ≤50 字, the slack absorbs counting drift. */
const EVIDENCE_MAX = 60

/**
 * Why a quote failed the evidence grep, as specifically as the quote says:
 * an ellipsis means two places were spliced into one (逐字原文 is one
 * continuous stretch); an over-long quote was cut at the cap and the cut no
 * longer matched; otherwise the words are not in the chapter.
 * @param raw - the quote as the subagent sent it.
 */
export function evidenceMiss(raw: unknown): 'evidence-spliced' | 'evidence-too-long' | 'evidence-not-found' {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (/…|\.{3}|。。。/.test(text)) return 'evidence-spliced'
  if (text.length > EVIDENCE_MAX) return 'evidence-too-long'
  return 'evidence-not-found'
}

/** A card name with the model's bracketed asides removed (「透镜（已登记c6）」 names 透镜). */
function bareName(name: string | undefined): string | undefined {
  const bare = name?.replace(/[（(][^）)]*[）)]/g, '').trim()
  return bare === undefined || bare === '' ? undefined : bare
}

/** Text compared for sameness: punctuation and whitespace are not content. */
function squashText(text: string): string {
  return text.replace(/[\s\p{P}]/gu, '')
}

/** Whether a chapter's body is one its memory has not read yet (写作中 or 待对账): the 对账 gate. */
function reconcilable(chapter: ChapterRecord, body: string): boolean {
  const phase = effectiveChapterPhase(chapter, bodyFingerprint(body))
  return phase === 'writing' || phase === 'stale'
}

/** The field that carries each role's main text (the card's face line). */
export const MAIN_FIELD: Readonly<Record<EntryRole, string>> = {
  character: 'name',
  world: 'rule',
  principle: 'principle',
  foreshadow: 'question',
  relation: 'name',
}

const ENTRY_ROLES = Object.values(NOVEL_ROLES) as EntryRole[]

/** A foreshadow the ledger still owes the reader (not yet resolved or dropped). */
function isLiveForeshadow(view: ForeshadowView): boolean {
  return view.state === '已埋' || view.state === '推进中'
}

/** One card field read as display text (numbers stringify, lists join). */
function fieldText(card: NovelCardView, key: string, max = 2000): string | undefined {
  const value = card.fields?.[key]
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return cleanText(value.join('\n'), max)
  return cleanText(value, max)
}

/** A card's main text: its role's main field, else the card's free text. */
/**
 * The opening clause of a setting, standing in for the name of a world card
 * written before names were required (「异界森林：树木……」 reads 异界森林).
 * @param text - the setting text.
 */
function leadClause(text: string | undefined): string | undefined {
  const clause = text?.split(/[：:，,。；;\n]|——/)[0]?.trim()
  return clause === undefined || clause === '' ? undefined : clause.length > 18 ? `${clause.slice(0, 18)}…` : clause
}

function mainTextOf(card: NovelCardView, role: EntryRole): string {
  return fieldText(card, MAIN_FIELD[role]) ?? cleanText(card.text) ?? ''
}

/**
 * Whether a new card of this role has every field its card type requires
 * (a character its name; a world card its name and its setting; …).
 * @param role - the role.
 * @param fields - the cleaned fields.
 */
export function hasRequiredFields(role: EntryRole, fields: Readonly<Record<string, NovelFieldValue>>): boolean {
  const defs = fieldDefsOf(role)
  return defs.every(def => def.required !== true || fields[def.key] !== undefined)
}

/**
 * The live card a new character or world card would duplicate: one of the
 * same role and the same name that is not archived. Names are what the model and the user tell
 * these cards apart by; two 艾文 cards are always a mistake.
 * @param entries - the work's entries.
 * @param role - the role of the card about to be written.
 * @param name - its name.
 * @returns the existing card's id and ref, or undefined.
 */
export function namesake(entries: WorkEntries, role: EntryRole, name: string | undefined): { readonly cardId: string; readonly ref: string } | undefined {
  if (name === undefined) return undefined
  const views = role === 'character' ? entries.characters.map(view => ({ ...view, status: view.cardStatus }))
    : role === 'world' ? entries.rules.filter(view => view.role === 'world').map(view => ({ ...view, name: view.name ?? '' }))
      : []
  // An unnamed world card (one from before names) goes by its opening words.
  const opens = (view: { readonly name?: string; readonly text?: string }): boolean =>
    role === 'world' && view.name === '' && view.text !== undefined && squashText(name) !== '' && squashText(view.text).startsWith(squashText(name))
  const found = views.find(view => view.status !== 'archived' && (view.name === name || (role === 'world' && settingNameKey(name) !== '' && settingNameKey(view.name ?? '') === settingNameKey(name)) || opens(view)))
  return found === undefined ? undefined : { cardId: found.cardId, ref: found.ref }
}

/**
 * A setting's title when the subagent gave none: its first clause, short —
 * so a world card never reaches the board without a name.
 * @param content - the setting.
 */
export function settingNameOf(content: string): string {
  const clause = content.split(/[，。；：、,.;:！？!?\n]/)[0]!.trim()
  return (clause === '' ? content : clause).slice(0, 16)
}

/**
 * Lay a manuscript out as paragraphs. Chinese prose breaks a paragraph with
 * one newline, but markdown joins single-newline lines into one paragraph —
 * a chapter sent that way renders as a single wall of text. A body with no
 * blank line at all therefore gets one between every line; a body that
 * already has blank lines is the author's own layout and is kept as is.
 * @param content - the manuscript as sent.
 * @returns the manuscript to write.
 */
export function manuscriptParagraphs(content: string): string {
  const body = content.replace(/\r\n?/g, '\n').replace(/^\n+/, '').trimEnd()
  if (/\n[ \t\u3000]*\n/.test(body)) return content
  const paragraphs = body.split('\n').map(line => line.trimEnd())
  return paragraphs.length <= 1 ? content : `${paragraphs.join('\n\n')}\n`
}

/** The foreshadow states a write may set: the rest come from the mention journal. */
const HAND_SET_FORESHADOW_STATES: ReadonlySet<string> = new Set(['未埋', '已埋', '已放弃'])

/**
 * Check agent-sent fields against the genre's seeded card type for a role:
 * known keys only, select values from their options, numbers as numbers,
 * lists joined one item per line (一行一件). A foreshadow's status takes only
 * the hand-set states — 推进中 and 已揭晓 follow from what the chapters do.
 * @returns the accepted fields and the keys that were ignored.
 */
export function cleanFields(role: EntryRole, raw: unknown): { readonly fields: Record<string, NovelFieldValue>; readonly ignored: string[] } {
  const defs = fieldDefsOf(role)
  const fields: Record<string, NovelFieldValue> = {}
  const ignored: string[] = []
  if (typeof raw !== 'object' || raw === null) return { fields, ignored }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const def = defs.find(candidate => candidate.key === key)
    if (def === undefined) {
      ignored.push(key)
      continue
    }
    if (def.type === 'number') {
      const n = cleanNumber(typeof value === 'string' ? Number(value) : value)
      if (n === undefined) ignored.push(key)
      else fields[key] = n
      continue
    }
    if (def.type === 'ref') {
      // Card handles (ids, refs or names), resolved by the caller against the work's cards.
      const tokens = (Array.isArray(value) ? value : refTokensOf(value))
        .map(token => cleanText(typeof token === 'number' ? String(token) : token, 80))
        .filter((token): token is string => token !== undefined)
      if (tokens.length === 0) ignored.push(key)
      else fields[key] = tokens
      continue
    }
    const text = Array.isArray(value) ? cleanText(value.map(String).join('\n')) : cleanText(typeof value === 'number' ? String(value) : value)
    if (text === undefined || (def.options !== undefined && !def.options.includes(text)) || (role === 'foreshadow' && key === 'status' && !HAND_SET_FORESHADOW_STATES.has(text))) {
      ignored.push(key)
      continue
    }
    fields[key] = text
  }
  return { fields, ignored }
}

/**
 * One work's cards, read for the brief and the ledger: the four role views,
 * plus what the engine needs to resolve refs (role by card id, the sidecar).
 */
export interface WorkEntries {
  readonly board: NovelBoardView
  readonly annotations: Annotations
  /** The role of every card in one of the four role categories (any status). */
  readonly roleOf: ReadonlyMap<string, EntryRole>
  readonly rules: readonly RuleView[]
  readonly foreshadows: readonly ForeshadowView[]
  readonly characters: readonly CharacterView[]
  readonly relations: readonly RelationView[]
  /** The newest chapter number — the sleeping baseline. */
  readonly currentChapter: number
}

/**
 * One card a gesture wrote, for the change history: on whose behalf, which
 * plot fields (all, when absent), at which chapter (the current one, when
 * absent), on what words.
 */
export interface CardWrite {
  readonly source: HistorySource
  readonly fields?: readonly string[]
  readonly chapter?: number
  readonly evidence?: string
}

/** A resolved card: its id and role. */
export interface CardHandle {
  readonly cardId: string
  readonly role: EntryRole
}

/** The empty sidecar. */
function emptyAnnotations(): Annotations {
  return { version: 1, refs: {}, notes: {} }
}

/**
 * Thrown by every public verb after {@link NovelService.dispose} ran (an
 * explicit teardown, or the borrowed Context's own disposal): a coded,
 * package-named refusal, never a silent operation on a dead Context. The
 * disposed instance stays dead — a rebuild over the same state root is a NEW
 * service instance's business (the reader/sidechat precedent, hardened into a
 * coded package error).
 */
export class NovelDisposedError extends Error {
  constructor(message: string, readonly code: 'disposed') {
    super(message)
    this.name = 'NovelDisposedError'
  }
}

/**
 * The canvas-novel's service core. Stateless apart from the context it borrows
 * for `ctx.fs` and the canvas, and the policy home it resolves each caller's
 * mode through. Disposal follows the borrowed Context: an instance mounted
 * dynamically dies with it, and a dead instance refuses every verb coded.
 */
export class NovelService {
  static inject = ['fs']

  /** The resolved state root (also the writable boundary of every fence). */
  readonly stateRoot: string

  /** The per-session policy home, captured only when the mounted filesystem actually confines. */
  private readonly sandboxPolicy: SandboxPolicyService | undefined

  /** Set by {@link dispose} (explicit, or the borrowed Context's teardown); every public verb refuses afterwards. */
  private disposed = false

  private readonly feedbackCandidates = new Map<string, string>()
  private readonly feedbackTurnTexts = new Map<string, string>()
  private readonly feedbackTurnOutcomes = new Map<string, 'completed' | 'interrupted'>()
  private readonly workQueues = new Map<string, Promise<void>>()

  /** Serialize cross-document mutations per work; per-file version guards still apply inside the queue. */
  private async withWorkLock<T>(workId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.workQueues.get(workId) ?? Promise.resolve()
    const result = previous.then(run, run)
    const tail = result.then(() => undefined, () => undefined)
    this.workQueues.set(workId, tail)
    try {
      return await result
    } finally {
      if (this.workQueues.get(workId) === tail) this.workQueues.delete(workId)
    }
  }

  private rememberFeedbackTurn<T>(map: Map<string, T>, key: string, value: T): void {
    map.delete(key)
    map.set(key, value)
    if (map.size <= 100) return
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }

  /**
   * @param ctx - host context carrying the mounted filesystem.
   * @param config - optional state-root override.
   */
  constructor(
    private readonly ctx: Context,
    config: NovelConfig = {},
  ) {
    this.stateRoot = resolveNovelStateRoot(config.stateRoot)
    // Eager by contract (`static inject = ['fs']`): the mounting Context MUST
    // provide the filesystem at construction — cordis never mounts the plugin
    // row without it, and a direct construction gets this honest failure
    // instead of a property-access TypeError deeper in.
    const fs = ctx.fs as Context['fs'] | undefined
    if (fs === undefined) {
      throw new Error(`${PACKAGE_NAME}: the mounting Context must provide fs at construction (the package injects ['fs'])`)
    }
    this.sandboxPolicy = fs.sandboxMode === undefined ? undefined : ctx.get('sandboxPolicy')
    // The borrowed Context's disposal IS this instance's disposal: an
    // instance mounted per-workspace dies with its mounting Context instead
    // of answering verbs off a dead scope.
    ctx.effect(() => () => { this.dispose() }, 'canvas-novel: dispose on context teardown')
  }

  private get fs(): Context['fs'] {
    return this.ctx.fs
  }

  /** The canvas service, probed per call (absent → no works). */
  private get canvas(): CanvasBoardSlice | undefined {
    return canvasBoardOf(this.ctx)
  }

  /**
   * Refuse one public verb after disposal: the instance is dead and nothing
   * it could still answer is meant to be consumed — reads included, so a
   * mounting side never keeps consuming a stale instance indefinitely.
   */
  private assertAlive(verb: string): void {
    if (this.disposed) throw new NovelDisposedError(`${PACKAGE_NAME}: ${verb} after dispose`, 'disposed')
  }

  /**
   * Tear the instance down (also wired to the borrowed Context's disposal at
   * construction). Idempotent and TERMINAL: afterwards every public verb
   * refuses with {@link NovelDisposedError}; a write that already passed the
   * write boundary may complete, one reaching it after disposal refuses.
   */
  dispose(): void {
    this.disposed = true
  }

  /**
   * Resolve the caller's fence at the policy home, BEFORE the boundary is
   * re-rooted: with a session, the session's own mode and id (today's
   * behavior, exceptions and all); without one (a host-side caller with no
   * conversation), the DEPLOYMENT DEFAULT mode with no session id — the
   * sidechat store's precedent; the fence is never skipped. `'denied'` means
   * the home could not resolve a session-less call at all: the write refuses
   * coded, never slips through unfenced. `undefined` means the mounted
   * backend does not confine.
   * @param session - the session that owns the gesture, when one carried it.
   * @returns the resolved policy, the refusal, or no confinement.
   */
  private resolveFence(session: Session | undefined): SandboxExecutionPolicy | 'denied' | undefined {
    if (this.sandboxPolicy === undefined) return undefined
    if (session !== undefined) return this.sandboxPolicy.resolve({ session })
    try {
      return this.sandboxPolicy.resolve({})
    } catch {
      return 'denied'
    }
  }

  /**
   * The policy one mutation carries: the caller's session — when there is
   * one — resolves the MODE and stamps its id, but the writable boundary is
   * the plugin's state root — a session's own workspace can never hold
   * deployment-level state (the canvas store's re-rooted fence). Without a
   * session the deployment default mode applies, with no id lent. `undefined`
   * means the mounted backend does not confine; `'denied'` refuses the write
   * (see {@link resolveFence}).
   * @param session - the session that owns the gesture, when one carried it.
   * @returns the policy to stamp onto the call.
   */
  private policyOf(session: Session | undefined): SandboxExecutionPolicy | 'denied' | undefined {
    const resolved = this.resolveFence(session)
    return resolved === undefined || resolved === 'denied' ? resolved : { ...resolved, workspaceRoot: this.stateRoot }
  }

  /** One work's directory under the state root. */
  private workDir(workId: string): string {
    return join(this.stateRoot, workId)
  }

  /** One per-work file's target. */
  private async fileTarget(workId: string, file: string): Promise<FsTarget> {
    return this.fs.resolve(file, { cwd: this.workDir(workId) })
  }

  /** The manuscript file one chapter record points at (`<workspace>/<title>/第{n}章.md`, the single source of truth). */
  private bodyPath(work: WorkMeta, chapter: ChapterRecord): string | undefined {
    return work.workspace === undefined ? undefined : join(work.workspace, work.title, chapter.file)
  }

  /**
   * Read one JSON document: the normalized data plus the freshness token, or
   * which way it failed. A corrupt or foreign file is NEVER rewritten from
   * this read — mutations refuse it rather than clobber something they cannot
   * understand (the canvas rule).
   */
  private async readJson<T>(target: FsTarget, normalize: (raw: unknown) => T | undefined): Promise<DocumentRead<T>> {
    try {
      const info = await this.fs.stat(target)
      if (info === undefined) return 'missing'
      let parsed: unknown
      try {
        parsed = JSON.parse(await this.fs.readText(target))
      } catch {
        return 'corrupt'
      }
      const data = normalize(parsed)
      return data === undefined ? 'corrupt' : { data, version: info.version }
    } catch (error) {
      if (error instanceof FsError && error.code === 'FS_NOT_FOUND') return 'missing'
      return 'corrupt'
    }
  }

  /**
   * The one place a JSON document is mutated: read, apply, write back under
   * the version from the read — one stale retry, never an unconditional
   * overwrite (the canvas mutate). A missing document is created only when
   * the caller passes a factory; a create-race retries exactly like a stale
   * write.
   * @param target - the resolved file target.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @param normalize - the document's tolerant reader.
   * @param createDefault - the factory for a missing document, or undefined to refuse missing.
   * @param change - the pure data-to-data edit, or an error code to refuse.
   */
  private async mutateJson<T extends object>(
    target: FsTarget,
    session: Session | undefined,
    normalize: (raw: unknown) => T | undefined,
    createDefault: (() => T) | undefined,
    change: (data: T, now: string) => T | NovelError,
  ): Promise<Mutation<T>> {
    const policy = this.policyOf(session)
    if (policy === 'denied') return { ok: false, error: 'denied' }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await this.readJson(target, normalize)
      if (current === 'corrupt') return { ok: false, error: 'io' }
      if (current === 'missing' && createDefault === undefined) return { ok: false, error: 'missing' }
      const creating = current === 'missing'
      const base: T = creating ? createDefault!() : (current as { data: T }).data
      const now = new Date().toISOString()
      const next = change(base, now)
      if (typeof next === 'string') return { ok: false, error: next }
      // The write boundary: a disposal that lands after the entry guard dies
      // here, never reaching the fs a rebuilt instance on the same root owns
      // (kept OUTSIDE the try so the refusal propagates as itself, not 'io').
      this.assertAlive('mutateJson')
      try {
        await this.fs.writeText(
          target, `${JSON.stringify(next, null, 2)}\n`,
          creating
            ? { kind: 'createIfAbsent' }
            : { kind: 'replaceIfVersion', version: FsVersion((current as { version: string }).version) },
          undefined, policy,
        )
        return { ok: true, data: next, created: creating }
      } catch (error) {
        const code = novelErrorOf(error)
        if (code === 'stale' && attempt === 0) continue
        return { ok: false, error: code }
      }
    }
    /* v8 ignore next -- the loop's second iteration always returns */
    return { ok: false, error: 'stale' }
  }

  /**
   * Append lines to one JSONL journal: read the raw text, concat the new
   * lines, write back under the version guard (one stale retry). `ctx.fs`
   * has no append verb, so append-only semantics ride the same guarded RMW
   * as the JSON documents — a lost race retries, never clobbers.
   * @param target - the resolved journal target.
   * `replace` makes the same write a chapter-scoped replace: existing lines
   * it matches are dropped first (a re-对账 replaces the chapter's previous
   * findings; unreadable lines are kept as they are).
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @param lines - the records to append (one JSON per line).
   * @param replace - which existing records the new lines replace.
   */
  private async appendJsonl(
    target: FsTarget,
    session: Session | undefined,
    lines: readonly Record<string, unknown>[],
    replace?: (record: Record<string, unknown>) => boolean,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    if (lines.length === 0 && replace === undefined) return { ok: true }
    const kept = (text: string): string => replace === undefined ? text : text.split('\n').filter(line => {
      if (line.trim() === '') return false
      try {
        const record = JSON.parse(line) as unknown
        return typeof record !== 'object' || record === null || !replace(record as Record<string, unknown>)
      } catch {
        return true
      }
    }).map(line => `${line}\n`).join('')
    const policy = this.policyOf(session)
    if (policy === 'denied') return { ok: false, error: 'denied' }
    const addition = lines.map(line => `${JSON.stringify(line)}\n`).join('')
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let existing = ''
      let version: string | undefined
      try {
        const info = await this.fs.stat(target)
        if (info !== undefined) {
          existing = kept(await this.fs.readText(target))
          version = info.version
        }
      } catch (error) {
        if (!(error instanceof FsError && error.code === 'FS_NOT_FOUND')) return { ok: false, error: novelErrorOf(error) }
      }
      if (version === undefined && addition === '') return { ok: true }
      // The write boundary (see mutateJson): outside the try, so the refusal propagates as itself.
      this.assertAlive('appendJsonl')
      try {
        await this.fs.writeText(
          target, existing + addition,
          version === undefined
            ? { kind: 'createIfAbsent' }
            : { kind: 'replaceIfVersion', version: FsVersion(version) },
          undefined, policy,
        )
        return { ok: true }
      } catch (error) {
        const code = novelErrorOf(error)
        if (code === 'stale' && attempt === 0) continue
        return { ok: false, error: code }
      }
    }
    /* v8 ignore next -- the loop's second iteration always returns */
    return { ok: false, error: 'stale' }
  }

  /** Read one JSONL journal tolerantly (bad lines drop out, a missing journal reads empty). */
  private async readJsonl<T>(target: FsTarget, normalize: (raw: unknown) => T | undefined): Promise<T[]> {
    let text: string
    try {
      text = await this.fs.readText(target)
    } catch {
      return []
    }
    const out: T[] = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        const record = normalize(JSON.parse(line))
        if (record !== undefined) out.push(record)
      } catch {
        // A half-written or hand-corrupted line drops out of the view; the journal itself is never rewritten.
      }
    }
    return out
  }

  /* ---------------------------------------------------------------- works */

  /** The board of a novel work, or undefined (no canvas, no board, not this genre). */
  private async readNovelBoard(workId: string): Promise<NovelBoardView | undefined> {
    const id = normalizeWorkId(workId)
    const canvas = this.canvas
    if (id === undefined || canvas === undefined) return undefined
    const read = await canvas.readBoard({ canvasId: id })
    if (!read.ok || read.board.genre?.id !== NOVEL_GENRE_ID) return undefined
    return read.board
  }

  /**
   * One work's view, read off its canvas: the gate every per-work verb passes
   * first. A canvas that is missing, unreadable or not of the novel genre is
   * no work (undefined), and so is every canvas when the canvas is absent.
   * @param workId - the canvas id.
   * @returns the work view, or undefined.
   */
  async readWorkMeta(workId: string): Promise<WorkMeta | undefined> {
    this.assertAlive('readWorkMeta')
    const board = await this.readNovelBoard(workId)
    return board === undefined ? undefined : { id: board.id, title: board.title, workspace: board.attachedWorkspaces[0] }
  }

  /**
   * The work one session writes into: the canvas it is bound to, when that
   * canvas is a novel work. The sidebar's focus never counts — a writing
   * session perceives only its bound canvas.
   * @param sessionId - the session.
   * @returns the work view, or undefined.
   */
  async boundWork(sessionId: string): Promise<WorkMeta | undefined> {
    this.assertAlive('boundWork')
    const canvas = this.canvas
    if (canvas === undefined) return undefined
    const canvasId = await canvas.boundCanvasId(sessionId)
    return canvasId === undefined ? undefined : this.readWorkMeta(canvasId)
  }

  /**
   * The works a session may bind to: the 长篇小说 canvases not archived.
   * @returns id and title per work, in the canvas list's order.
   */
  async listWorks(): Promise<readonly { readonly id: string; readonly title: string }[]> {
    this.assertAlive('listWorks')
    const canvas = this.canvas
    if (canvas === undefined) return []
    const { items } = await canvas.listCanvases()
    return items
      .filter(item => item.genre === NOVEL_GENRE.id && item.archivedAt === null)
      .map(item => ({ id: item.id, title: item.title }))
  }

  /**
   * Bind the calling session to one work, named by canvas id or title (an
   * exact title wins; otherwise a unique title containing the name). The
   * model binds by the conversation's subject; the chip stays the user's
   * own way to do the same. The session is NOT optional here: binding is a
   * session's own gesture, so a session-less caller has nothing to bind.
   * @param name - canvas id or (part of) the title.
   * @param session - the session being bound.
   * @returns the bound work, or the failure with the candidates to choose from.
   */
  async bindWork(name: string, session: Session): Promise<
    | { readonly ok: true; readonly work: { readonly id: string; readonly title: string } }
    | { readonly ok: false; readonly error: NovelError | 'ambiguous'; readonly works: readonly { readonly id: string; readonly title: string }[] }
  > {
    this.assertAlive('bindWork')
    const canvas = this.canvas
    const works = await this.listWorks()
    const wanted = name.trim().replace(/^《(.*)》$/, '$1')
    const exact = works.filter(work => work.id === wanted || work.title === wanted)
    const matches = exact.length > 0 ? exact : works.filter(work => wanted !== '' && work.title.includes(wanted))
    if (canvas === undefined || matches.length === 0) return { ok: false, error: 'missing', works }
    if (matches.length > 1) return { ok: false, error: 'ambiguous', works: matches }
    const work = matches[0]!
    const bound = await canvas.bindSession({ canvasId: work.id }, session)
    if (!bound.ok) return { ok: false, error: bound.error === 'missing' ? 'missing' : 'io', works }
    return { ok: true, work }
  }

  /* -------------------------------------------------------------- entries */

  /** Read the sidecar (missing/corrupt reads as empty — mutations re-check through mutateJson). */
  private async readAnnotations(workId: string): Promise<Annotations> {
    const read = await this.readJson(await this.fileTarget(workId, WORK_FILES.annotations), normalizeAnnotations)
    return typeof read === 'object' ? read.data : emptyAnnotations()
  }

  /**
   * One work's cards in the four role categories, as views: the main text off
   * its field, the ref off the sidecar (the card id until one is allocated),
   * a foreshadow's activity off the mention journal, a character's 当前态 off
   * the sidecar note, a relation's progress off the relation journal.
   * @param workId - the canvas id.
   * @returns the entries, or undefined when the canvas is no novel work.
   */
  async readEntries(workId: string): Promise<WorkEntries | undefined> {
    this.assertAlive('readEntries')
    const board = await this.readNovelBoard(workId)
    if (board === undefined) return undefined
    const [annotations, mentions, chapters, relationJournal] = await Promise.all([
      this.readAnnotations(board.id), this.listMentions({ workId: board.id }), this.readChapters(board.id),
      this.listRelationJournal({ workId: board.id }),
    ])
    return entriesOf(board, annotations, mentions, chapters, relationJournal)
  }

  /**
   * Give every role card on the board a display ref, merge engine notes in,
   * and log what moved on the plot fields — one guarded sidecar write. A card
   * keeps the number it has unless another card in its numbering space holds
   * it already (first in board order wins); a card without one draws max+1.
   *
   * The change history rides the same pass: each character, world and
   * relation card's plot fields ({@link plotOf}) diff against the snapshot
   * the sidecar kept; the moves in fields a `writes` entry names go to that
   * write's source and chapter, every other move is the person's own canvas
   * edit (你改的, at the current chapter). Character and world moves land in
   * `history.jsonl`; a relation's own record is its journal, so the person's
   * edit of its type or stage appends a `type` / `set` line there (the bar
   * restarts) and our writes journal themselves. The first pass on a work
   * only takes the snapshot. Nothing is written when nothing changes, so
   * reads may call this freely.
   * @param workId - the canvas id.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @param board - the board as just returned by a card mutation, or undefined to read it.
   * @param notes - per-card note fields to merge (later fields win).
   * @param writes - the cards this gesture wrote, and on whose behalf.
   * @returns the fresh sidecar, or the failure code.
   */
  async ensureRefs(
    workId: string,
    session: Session | undefined,
    board?: NovelBoardView,
    notes: ReadonlyMap<string, CardNote> = new Map(),
    writes: ReadonlyMap<string, CardWrite> = new Map(),
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly annotations?: Annotations }> {
    this.assertAlive('ensureRefs')
    const current = board ?? await this.readNovelBoard(workId)
    if (current === undefined) return { ok: false, error: 'missing' }
    const roleOf = rolesOn(current)
    const currentChapter = (await this.readChapters(current.id)).reduce((max, chapter) => Math.max(max, chapter.n), 0)
    let historyLines: HistoryEntry[] = []
    let relationLines: Record<string, unknown>[] = []
    const apply = (data: Annotations): Annotations | undefined => {
      const now = new Date().toISOString()
      const used: Record<RefGroup, Set<number>> = { character: new Set(), relation: new Set(), entry: new Set() }
      const refs: Record<string, number> = { ...data.refs }
      const waiting: { cardId: string; group: RefGroup }[] = []
      let changed = false
      for (const card of current.cards) {
        const role = roleOf.get(card.id)
        if (role === undefined) continue
        const group = refGroupOf(role)
        const n = refs[card.id]
        if (n !== undefined && !used[group].has(n)) used[group].add(n)
        else waiting.push({ cardId: card.id, group })
      }
      for (const { cardId, group } of waiting) {
        const n = Math.max(0, ...used[group]) + 1
        used[group].add(n)
        refs[cardId] = n
        changed = true
      }
      const merged: Record<string, CardNote> = { ...data.notes }
      for (const [cardId, note] of notes) {
        merged[cardId] = { ...merged[cardId], ...note }
        changed = true
      }
      historyLines = []
      relationLines = []
      for (const card of current.cards) {
        const role = roleOf.get(card.id)
        if (role === undefined || PLOT_FIELDS[role] === undefined) continue
        const after = plotOf(role, card.fields, merged[card.id]?.currentState)
        const before = merged[card.id]?.plot
        if (before !== undefined && JSON.stringify(before) === JSON.stringify(after)) continue
        merged[card.id] = { ...merged[card.id], plot: after }
        changed = true
        if (data.historySince === undefined) continue
        const write = writes.get(card.id)
        if (role === 'relation') {
          if (write !== undefined) continue
          relationLines.push(...relationEditLines(card.id, before, after, currentChapter))
          continue
        }
        const line = (source: HistorySource, changes: HistoryChange[], at: CardWrite | undefined): HistoryEntry => ({
          cardId: card.id, chapter: at?.chapter ?? currentChapter, source, kind: before === undefined ? 'create' : 'change', changes,
          ...(at?.evidence === undefined ? {} : { evidence: at.evidence }), createdAt: now,
        })
        const changes = plotDiff(role, before ?? {}, after)
        const ours = changes.filter(change => write !== undefined && (write.fields === undefined || write.fields.includes(change.field)))
        const theirs = changes.filter(change => !ours.includes(change))
        if (ours.length > 0) historyLines.push(line(write!.source, ours, write))
        if (theirs.length > 0) historyLines.push(line('user', theirs, undefined))
      }
      if (data.historySince === undefined) changed = true
      return changed ? { version: 1, refs, notes: merged, historySince: data.historySince ?? now } : undefined
    }
    const snapshot = await this.readAnnotations(current.id)
    if (apply(snapshot) === undefined) return { ok: true, annotations: snapshot }
    const outcome = await this.mutateJson(
      await this.fileTarget(current.id, WORK_FILES.annotations), session,
      normalizeAnnotations, emptyAnnotations,
      data => apply(data) ?? data,
    )
    if (!outcome.ok) return { ok: false, error: outcome.error }
    const logged = await this.appendJsonl(await this.fileTarget(current.id, WORK_FILES.history), session, historyLines as unknown as Record<string, unknown>[])
    if (!logged.ok) return { ok: false, error: logged.error ?? 'io' }
    const journaled = await this.appendJsonl(await this.fileTarget(current.id, WORK_FILES.relations), session, relationLines)
    return journaled.ok ? { ok: true, annotations: outcome.data } : { ok: false, error: journaled.error ?? 'io' }
  }

  /**
   * Find one card from any handle the model or a plan may send: an exact
   * card id, a ref (`c3`, `r2`, `#12`, `w12`), a bare number (its numbering space
   * picked by the role hint), or — characters — an exact name.
   * @param entries - the work's entries.
   * @param token - the handle.
   * @param roleHint - the role the context expects (decides a bare number's space).
   * @returns the card, or undefined.
   */
  resolveCard(entries: WorkEntries, token: unknown, roleHint?: EntryRole): CardHandle | undefined {
    this.assertAlive('resolveCard')
    const text = typeof token === 'number' ? String(token) : cleanText(token, 200)
    if (text === undefined) return undefined
    const direct = entries.roleOf.get(text)
    if (direct !== undefined) return { cardId: text, role: direct }
    const ref = parseRef(text)
    if (ref !== undefined) {
      const group = /^\d/.test(text) && roleHint !== undefined ? refGroupOf(roleHint) : ref.group
      for (const [cardId, role] of entries.roleOf) {
        if (refGroupOf(role) === group && entries.annotations.refs[cardId] === ref.n) return { cardId, role }
      }
      return undefined
    }
    if (roleHint === undefined || roleHint === 'character') {
      const character = entries.characters.find(view => view.name === text)
        ?? entries.characters.find(view => bareName(view.name) !== undefined && bareName(view.name) === bareName(text))
      if (character !== undefined) return { cardId: character.cardId, role: 'character' }
    }
    if (roleHint === undefined || roleHint === 'world') {
      const setting = entries.rules.find(view => view.role === 'world' && view.status !== 'archived' && (view.name === text || bareName(view.name) === bareName(text)))
      if (setting !== undefined) return { cardId: setting.cardId, role: 'world' }
    }
    return undefined
  }

  /**
   * The agent's card write. Without an id it lands a new card in the
   * role's category live — kept at once, in the brief and the ledger, marked
   * new (✦) on the board until the user looks; a character or world
   * card whose name a live card already has is refused as `duplicate`, naming
   * that card; with an id it merges the given fields into that
   * card (absent fields keep). Fields are checked against the genre's card
   * type; unknown keys are ignored and reported back. A relation card goes
   * through {@link NovelService.writeRelation}.
   * @param request - work id, role, optional card handle, fields, optional comment.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the card's id and ref, or the failure code.
   */
  async writeCard(
    request: {
      readonly workId: string; readonly role: EntryRole; readonly id?: string; readonly fields: unknown; readonly comment?: string
      /** A new setting's shelf (体系 / 地点 / 势力 / 物种与道具); absent: 体系, or the old 世界 category's 类型 on a board from before. */
      readonly sort?: SettingSort
    },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly cardId?: string; readonly ref?: string; readonly ignored?: readonly string[]; readonly problem?: string }> {
    this.assertAlive('writeCard')
    const canvas = this.canvas
    const entries = await this.readEntries(request.workId)
    if (canvas === undefined || entries === undefined) return { ok: false, error: 'missing' }
    const { fields, ignored } = cleanFields(request.role, request.fields)
    if (request.role === 'relation') return this.writeRelation(entries, request, fields, ignored, session)
    // Links (属于 / 据点 / 所属势力 / 常在地点) go in as card ids: a ref or a
    // name the work knows; a handle nobody answers is dropped and reported.
    for (const key of LINK_FIELDS) {
      const tokens = fields[key]
      if (!Array.isArray(tokens)) continue
      const hint: EntryRole = key === 'faction' || key === 'home' || key === 'parent' || key === 'base' ? 'world' : request.role
      const ids = [...new Set(tokens.map(token => this.resolveCard(entries, token, hint)).filter(handle => handle?.role === 'world').map(handle => handle!.cardId))]
      if (ids.length === 0) {
        delete fields[key]
        ignored.push(key)
      } else {
        fields[key] = ids
      }
    }
    if (request.role === 'foreshadow') {
      // Whether a question is in the text is the 对账's call, never the
      // model's: it may only set one up (未埋) or drop it (已放弃).
      if (fields['status'] !== undefined && fields['status'] !== '未埋' && fields['status'] !== '已放弃') {
        delete fields['status']
        ignored.push('status')
      }
      if (fields['plantedAt'] !== undefined) {
        delete fields['plantedAt']
        ignored.push('plantedAt')
      }
      if (request.id === undefined && fields['status'] === undefined) fields['status'] = '未埋'
    }
    let mutation: NovelBoardMutation
    let cardId: string
    if (request.id !== undefined) {
      const handle = this.resolveCard(entries, request.id, request.role)
      if (handle === undefined || handle.role !== request.role) return { ok: false, error: 'missing' }
      if (Object.keys(fields).length === 0) return { ok: false, error: 'invalid-name', ignored }
      const card = entries.board.cards.find(candidate => candidate.id === handle.cardId)!
      cardId = handle.cardId
      mutation = await canvas.patchCard({ canvasId: entries.board.id, cardId, fields: { ...card.fields, ...fields } }, session)
    } else {
      const category = categoryOf(entries.board, request.role, request.sort ?? (request.role === 'world' ? settingSortOf(typeof fields['kind'] === 'string' ? fields['kind'] : undefined) : undefined))
      // The shelf is the category; 类型 is only a field on the old 世界 type.
      if (request.role === 'world' && entries.board.categories.find(row => row.id === category)?.role !== 'world') delete fields['kind']
      if (category === undefined || !hasRequiredFields(request.role, fields)) {
        const required = fieldDefsOf(request.role).filter(field => field.required === true).map(field => `「${field.label}」`)
        return { ok: false, error: 'invalid-name', ignored, problem: `新建要有${required.join('、') || '主字段'}。` }
      }
      const existing = namesake(entries, request.role, typeof fields['name'] === 'string' ? fields['name'] : undefined)
      if (existing !== undefined) return { ok: false, error: 'duplicate', cardId: existing.cardId, ref: existing.ref, ignored }
      const comment = cleanText(request.comment, 500)
      mutation = await canvas.proposeCard({
        canvasId: entries.board.id, kind: category, text: '', fields, live: true,
        ...(comment === undefined ? {} : { comment }),
      }, session)
      if (!mutation.ok) return { ok: false, error: canvasErrorOf(mutation.error) }
      cardId = mutation.board.cards[mutation.board.cards.length - 1]!.id
    }
    if (!mutation.ok) return { ok: false, error: canvasErrorOf(mutation.error) }
    const write: CardWrite = request.id === undefined ? { source: 'model' } : { source: 'model', fields: Object.keys(fields) }
    const refs = await this.ensureRefs(entries.board.id, session, mutation.board, new Map(), new Map([[cardId, write]]))
    const n = refs.annotations?.refs[cardId]
    return { ok: true, cardId, ref: n === undefined ? cardId : refOf(request.role, n), ignored }
  }

  /**
   * writeCard for a relation card. 双方 resolves to two distinct characters
   * (without it, the name `甲 × 乙` is read against the roster), the name
   * follows the pair when none is given, the stage reads against the type —
   * a level's name or number, 裂痕 or 决裂; a new card starts at the first
   * level, a new type keeps the level unless the pair moves into or out of
   * 对手 (then the first level) — and one pair holds one card. The relation
   * journal records the start, and any stage or type the write moves (the
   * pair's progress restarts).
   */
  private async writeRelation(
    entries: WorkEntries,
    request: { readonly id?: string; readonly comment?: string },
    fields: Record<string, NovelFieldValue>,
    ignored: string[],
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly cardId?: string; readonly ref?: string; readonly ignored?: readonly string[]; readonly problem?: string }> {
    const canvas = this.canvas!
    const handle = request.id === undefined ? undefined : this.resolveCard(entries, request.id, 'relation')
    if (request.id !== undefined && handle?.role !== 'relation') return { ok: false, error: 'missing' }
    const before = handle === undefined ? undefined : entries.relations.find(view => view.cardId === handle.cardId)
    const card = handle === undefined ? undefined : entries.board.cards.find(candidate => candidate.id === handle.cardId)
    if (before !== undefined && Object.keys(fields).length === 0) return { ok: false, error: 'invalid-name', ignored }
    const living = entries.characters.filter(view => view.cardStatus !== 'archived')
    const givenName = typeof fields['name'] === 'string' ? fields['name'] : undefined
    let pair: readonly string[]
    let unknown: string[] = []
    if (Array.isArray(fields['pair'])) {
      const tokens = fields['pair'].map(String)
      const ids = tokens.map(token => this.resolveCard(entries, token, 'character'))
      unknown = tokens.filter((_, index) => ids[index]?.role !== 'character')
      pair = unknown.length === 0 ? [...new Set(ids.map(id => id!.cardId))] : []
    } else {
      pair = before !== undefined && before.pair.length === 2 ? before.pair : pairFromName(living, givenName ?? before?.name)
    }
    const type = relationTypeOf(fields['type']) ?? before?.type
    if (pair.length !== 2) {
      const roster = living.map(view => `${view.ref} ${view.name}`).join('、')
      return {
        ok: false, error: 'invalid-name', ignored,
        problem: `双方要正好两张人物卡${unknown.length === 0 ? '' : `（认不出：${unknown.join('、')}）`}：写两个人的编号或名字，用逗号隔开，如「双方：c1，c2」。现有人物：${roster || '（还没有人物卡）'}。`,
      }
    }
    if (type === undefined) {
      return { ok: false, error: 'invalid-name', ignored, problem: `类型要从 ${RELATION_TYPES.join(' / ')} 里选一个${fields['type'] === undefined ? '' : `（收到的是「${String(fields['type'])}」）`}。` }
    }
    const twin = entries.relations.find(view => view.cardId !== before?.cardId && view.cardStatus !== 'archived' && samePair(view.pair, pair))
    if (twin !== undefined) return { ok: false, error: 'duplicate', cardId: twin.cardId, ref: twin.ref, ignored }

    // The stage: what the write names, else the level the card stood at (restarted when the type change calls for it).
    let level = before?.level
    let rift = before?.rift
    if (before !== undefined && type !== before.type && typeChangeOf(before.type, type, before.rift) !== 'keep') level = 1
    if (fields['stage'] !== undefined) {
      const read = readRelationStage(type, fields['stage'])
      if (read.level === undefined && read.rift === undefined) ignored.push('stage')
      else {
        level = read.level ?? level
        rift = read.rift
      }
    }
    const stage = rift ?? stageNameOf(type, level ?? 1)
    const names = pair.map(id => entries.characters.find(view => view.cardId === id)?.name ?? id)
    const next: Record<string, NovelFieldValue> = {
      ...card?.fields, ...fields,
      name: givenName ?? before?.name ?? `${names[0]} × ${names[1]}`,
      pair: [...pair], type, stage,
    }
    const event: RelationEvent | undefined = before === undefined ? 'start'
      : type !== before.type ? 'type'
        : stage === before.stage ? undefined
          : rift === '裂痕' ? 'crack' : rift === '决裂' ? 'break' : before.rift !== undefined ? 'fix' : 'set'

    let mutation: NovelBoardMutation
    let cardId: string
    if (card !== undefined) {
      cardId = card.id
      mutation = await canvas.patchCard({ canvasId: entries.board.id, cardId, fields: next }, session)
    } else {
      const category = categoryOf(entries.board, 'relation')
      if (category === undefined) return { ok: false, error: 'invalid-name', ignored, problem: '这块画布没有「关系」分类。' }
      const comment = cleanText(request.comment, 500)
      mutation = await canvas.proposeCard({
        canvasId: entries.board.id, kind: category, text: '', fields: next, live: true,
        ...(comment === undefined ? {} : { comment }),
      }, session)
      if (!mutation.ok) return { ok: false, error: canvasErrorOf(mutation.error) }
      cardId = mutation.board.cards[mutation.board.cards.length - 1]!.id
    }
    if (!mutation.ok) return { ok: false, error: canvasErrorOf(mutation.error) }
    if (event !== undefined) {
      const appended = await this.appendJsonl(await this.fileTarget(entries.board.id, WORK_FILES.relations), session, [stageLine({
        relationId: cardId, chapter: entries.currentChapter, event, stage,
        ...(rift === undefined ? { level: level ?? 1 } : {}),
        ...(event === 'type' ? { fromType: before!.type, toType: type } : {}),
      })])
      if (!appended.ok) return { ok: false, error: appended.error ?? 'io' }
    }
    const refs = await this.ensureRefs(entries.board.id, session, mutation.board, new Map(), new Map([[cardId, { source: 'model' }]]))
    const n = refs.annotations?.refs[cardId]
    return { ok: true, cardId, ref: n === undefined ? cardId : refOf('relation', n), ignored }
  }

  /* ---------------------------------------------------------- experiences */

  /** List the experience journal (optionally one character's), oldest first. */
  async listExperiences(request: { readonly workId: string; readonly characterId?: string }): Promise<ExperienceEntry[]> {
    this.assertAlive('listExperiences')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return []
    const deleted = await this.deletedChapterNumbers(id)
    const entries = await this.readJsonl(await this.fileTarget(id, WORK_FILES.experiences), raw => normalizeExperience(raw))
    return entries.filter(entry => !journalRecordIsChapterOwned(WORK_FILES.experiences, entry, deleted) && (request.characterId === undefined || entry.characterId === request.characterId))
  }

  /** The mention journal (a foreshadow card's chapter track), optionally one card's, oldest first. */
  async listMentions(request: { readonly workId: string; readonly foreshadowId?: string }): Promise<MentionEntry[]> {
    this.assertAlive('listMentions')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return []
    const deleted = await this.deletedChapterNumbers(id)
    const entries = await this.readJsonl(await this.fileTarget(id, WORK_FILES.mentions), raw => normalizeMention(raw))
    return entries.filter(entry => !journalRecordIsChapterOwned(WORK_FILES.mentions, entry, deleted) && (request.foreshadowId === undefined || entry.foreshadowId === request.foreshadowId))
  }

  /** The relation journal (a relation card's points and stage events), optionally one card's, oldest first. */
  async listRelationJournal(request: { readonly workId: string; readonly relationId?: string }): Promise<RelationEntry[]> {
    this.assertAlive('listRelationJournal')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return []
    const deleted = await this.deletedChapterNumbers(id)
    const entries = await this.readJsonl(await this.fileTarget(id, WORK_FILES.relations), raw => normalizeRelationEntry(raw))
    return entries.filter(entry => !journalRecordIsChapterOwned(WORK_FILES.relations, entry, deleted) && (request.relationId === undefined || entry.relationId === request.relationId))
  }

  /** The card change history (plot fields of characters and world cards), optionally one card's, oldest first. */
  async listHistory(request: { readonly workId: string; readonly cardId?: string }): Promise<HistoryEntry[]> {
    this.assertAlive('listHistory')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return []
    const deleted = await this.deletedChapterNumbers(id)
    const entries = await this.readJsonl(await this.fileTarget(id, WORK_FILES.history), raw => normalizeHistoryEntry(raw))
    return entries.filter(entry => !journalRecordIsChapterOwned(WORK_FILES.history, entry, deleted) && (request.cardId === undefined || entry.cardId === request.cardId))
  }

  /* ------------------------------------------------------------- chapters */

  /** Read every chapter generation, including non-content tombstones. */
  private async readChapterSlots(workId: string): Promise<ChapterRecord[]> {
    const read = await this.readJson(await this.fileTarget(workId, WORK_FILES.chapters), raw => normalizeChapterTable(raw))
    return typeof read === 'object' ? read.data.chapters : []
  }

  /** Read only active chapters; tombstones remain solely to keep generations distinct. */
  private async readChapters(workId: string): Promise<ChapterRecord[]> {
    return (await this.readChapterSlots(workId)).filter(row => row.deletedAt === undefined)
  }

  /** Deleted display numbers whose cleanup must not leak into active reads. */
  private async deletedChapterNumbers(workId: string): Promise<Set<number>> {
    return deletedChapterNumbers(await this.readChapterSlots(workId))
  }

  /** The manuscript's fingerprint, undefined when it is empty or gone (the 写作中 / 待对账 derivation). */
  private async fingerprintOf(work: WorkMeta, chapter: ChapterRecord): Promise<string | undefined> {
    return bodyFingerprint(await this.readChapterBody(work, chapter))
  }

  /** The chapter index, seq-ordered, with the effective phase derived per row. */
  /**
   * What a room's desk line needs to tell a write's effect (desk.ts): the
   * work's cards as the canvas holds them and its chapters, read before and
   * after one novel tool call.
   * @param workId - the work (its canvas id).
   * @returns the snapshot, or undefined when the canvas cannot be read.
   */
  async deskSnapshot(workId: string): Promise<{ readonly title: string; readonly cards: readonly NovelCardView[]; readonly chapters: readonly ChapterRow[] } | undefined> {
    this.assertAlive('deskSnapshot')
    const read = await this.canvas?.readBoard({ canvasId: workId })
    if (read === undefined || !read.ok) return undefined
    return { title: read.board.title, cards: read.board.cards, chapters: await this.listChapters({ workId }) }
  }

  /**
   * Each category of a work as a desk line names it: its label (the board's,
   * else the genre seed's by role) and the field a card of it is named by
   * (the seed's first required line field, the canvas's title rule).
   * @param workId - the work (its canvas id).
   */
  async categoryNames(workId: string): Promise<ReadonlyMap<string, { readonly label: string; readonly titleKey?: string }>> {
    this.assertAlive('categoryNames')
    const read = await this.canvas?.readBoard({ canvasId: workId })
    if (read === undefined || !read.ok) return new Map()
    return new Map(read.board.categories.map((category) => {
      const seed = NOVEL_GENRE.categories.find(row => row.role === category.role) ?? (category.role === 'world' ? LEGACY_WORLD_SEED : undefined)
      const fields = seed?.definition?.fields ?? []
      const title = fields.find(field => field.type === 'line' && field.required === true) ?? fields.find(field => field.type === 'line')
      const label = (category as { label?: string }).label?.trim() || seed?.label || ''
      return [category.id, { label, ...title === undefined ? {} : { titleKey: title.key } }]
    }))
  }

  async listChapters(request: { readonly workId: string }): Promise<ChapterRow[]> {
    this.assertAlive('listChapters')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return []
    const meta = await this.readWorkMeta(id)
    if (meta === undefined) return []
    const chapters = [...await this.readChapters(id)].sort((a, b) => a.seq - b.seq || a.n - b.n)
    const out: { chapter: ChapterRecord; phase: EffectiveChapterPhase }[] = []
    for (const chapter of chapters) {
      out.push({ chapter, phase: effectiveChapterPhase(chapter, await this.fingerprintOf(meta, chapter)) })
    }
    return out
  }

  /** Read one chapter's manuscript (a missing body reads as empty — the metadata stays openable). */
  async readChapterBody(work: WorkMeta, chapter: ChapterRecord): Promise<string> {
    this.assertAlive('readChapterBody')
    const path = this.bodyPath(work, chapter)
    if (path === undefined) return ''
    try {
      return await this.fs.readText(await this.fs.resolve(path))
    } catch {
      return ''
    }
  }

  /** One chapter by number, with its body and effective phase. */
  async readChapter(request: { readonly workId: string; readonly n: number }): Promise<{
    readonly ok: boolean
    readonly error?: NovelError
    readonly chapter?: ChapterRecord
    readonly phase?: EffectiveChapterPhase
    readonly body?: string
  }> {
    this.assertAlive('readChapter')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return { ok: false, error: 'invalid-name' }
    const meta = await this.readWorkMeta(id)
    if (meta === undefined) return { ok: false, error: 'missing' }
    const chapter = (await this.readChapters(id)).find(candidate => candidate.n === request.n)
    if (chapter === undefined) return { ok: false, error: 'missing' }
    const body = await this.readChapterBody(meta, chapter)
    return { ok: true, chapter, phase: effectiveChapterPhase(chapter, bodyFingerprint(body)), body }
  }

  /**
   * The person's own edit of a chapter's text on the chapter page (2026-11-01):
   * written through the same fenced path as the agent's, refused as `stale`
   * when the file moved since the page read it. A chapter the 对账 had read
   * stays 已对账 when the change is under 5% of it — the change is noted on
   * the row instead; a bigger change reads 待对账 as any other.
   * @param request - work id, chapter number, the full new text, and the fingerprint the page read.
   * @param session - the session that owns the gesture; supplies the fence.
   * @returns how many characters changed and whether the chapter stayed reconciled.
   */
  async editChapterBody(
    request: { readonly workId: string; readonly n: number; readonly text: string; readonly baseHash?: string },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly changed?: number; readonly kept?: boolean }> {
    this.assertAlive('editChapterBody')
    const read = await this.readChapter({ workId: request.workId, n: request.n })
    if (!read.ok || read.chapter === undefined) return { ok: false, error: read.error ?? 'missing' }
    const before = read.body ?? ''
    if (request.baseHash !== undefined && (bodyFingerprint(before) ?? '') !== request.baseHash) return { ok: false, error: 'stale' }
    const text = request.text.replace(/\r\n?/g, '\n')
    let start = 0
    while (start < before.length && start < text.length && before[start] === text[start]) start += 1
    let end = 0
    while (end < before.length - start && end < text.length - start && before[before.length - 1 - end] === text[text.length - 1 - end]) end += 1
    const changed = Math.max(before.length - start - end, text.length - start - end)
    if (changed === 0) return { ok: true, changed: 0, kept: true }
    const written = await this.writeChapter({ workId: request.workId, n: request.n, title: read.chapter.title, content: text, replace: true, byPerson: true }, session)
    if (!written.ok) return { ok: false, error: written.error ?? 'io' }
    const wasReconciled = read.phase === 'extracted' || read.phase === 'reviewed'
    const total = Math.max(1, before.replace(/\s+/g, '').length)
    const kept = wasReconciled && changed / total < 0.05
    if (kept) {
      const workId = normalizeWorkId(request.workId)!
      await this.mutateJson(await this.fileTarget(workId, WORK_FILES.chapters), session, raw => normalizeChapterTable(raw), undefined, (table, now) => {
        const row = table.chapters.find(candidate => candidate.n === request.n && candidate.deletedAt === undefined)
        if (row === undefined) return 'missing'
        const mutable = row as { -readonly [K in keyof ChapterRecord]: ChapterRecord[K] }
        mutable.bodyHash = bodyFingerprint(text)!
        mutable.wordCount = text.replace(/\s+/g, '').length
        mutable.editedAfterExtract = (row.editedAfterExtract ?? 0) + changed
        mutable.updatedAt = now
        return table
      })
    }
    return { ok: true, changed, kept }
  }

  /**
   * Create one chapter (n allocates max+1, the file name derives from n —
   * free-form names are never stored) or update its title/plan. seq defaults
   * to n; an explicit seq inserts the chapter between its neighbors. A plan's
   * foreshadow ops and characters are stored as card ids when they resolve
   * (a ref or a name the board does not know is kept as written).
   *
   * `content` (the F1-2 rule): given, the manuscript body is written to
   * `<workspace>/<title>/第{n}章.md` FIRST — through the calling session's
   * resolved mode with the boundary re-rooted at the work's mounted workspace
   * (the canvas exportManuscript fence) — and only then does the chapter
   * register. A denied/failed write refuses the registration: a chapter never
   * registers onto an empty slot again. A file that already holds a body is
   * refused (`body-exists`) unless `replace` is set — a registration must
   * never overwrite the manuscript it registers; with `replace` it is
   * rewritten under the version from the stat just taken; a missing parent directory is
   * created by the fs layer. The plan-only path (no content) registers as
   * planning without touching the workspace.
   * @param request - the chapter data.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the fresh record, or the failure code.
   */
  async writeChapter(
    request: WriteChapterRequest,
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly chapter?: ChapterRecord; readonly unknown?: readonly string[]; readonly existingLength?: number; readonly attachedWorkspace?: string }> {
    this.assertAlive('writeChapter')
    const workId = normalizeWorkId(request.workId)
    const title = cleanText(request.title, 200)
    if (workId === undefined || title === undefined) return { ok: false, error: 'invalid-name' }
    const meta = await this.readWorkMeta(workId)
    if (meta === undefined) return { ok: false, error: 'missing' }
    const currentRows = await this.readChapters(workId)
    if (request.n === undefined || !currentRows.some(row => row.n === request.n)) {
      const targetN = request.n ?? currentRows.reduce((max, row) => Math.max(max, row.n), 0) + 1
      if (await this.pendingChapterReuse(workId, targetN)) return { ok: false, error: 'cleanup-pending' }
    }
    const rawPlan = request.plan === undefined ? undefined : normalizePlan(request.plan)
    if (request.plan !== undefined && rawPlan === undefined) return { ok: false, error: 'invalid-name' }
    // Where this plan is put to the person (see `ChapterRecord.planAsk`).
    const askSeq = latestUserSeq(session)
    const ask = session === undefined || askSeq === undefined ? undefined : { session: String(session.id), userSeq: askSeq }
    let plan = rawPlan
    if (rawPlan !== undefined) {
      const resolved = await this.resolvePlan(workId, rawPlan)
      if ('unknown' in resolved) return { ok: false, error: 'unknown-foreshadow', unknown: resolved.unknown }
      plan = resolved.plan
    }
    const content = typeof request.content === 'string' && request.content.trim().length > 0
      ? manuscriptParagraphs(request.content.slice(0, 2_000_000))
      : undefined
    const byUser = request.byUser === true
    // 用户原稿 never takes a plan: the plan is the model's proposal for a
    // chapter it is about to write, and a draft the user wrote has nothing
    // left to propose (the 对账 reads what the text did, not what was meant).
    if (plan !== undefined) {
      const row = request.n === undefined ? undefined : (await this.readChapters(workId)).find(candidate => candidate.n === request.n)
      if (byUser || row?.byUser === true) return { ok: false, error: 'plan-on-draft' }
    }

    // 计划门禁: the model writes a body only into a chapter whose plan the user
    // confirmed; the user's own text (用户原稿) needs no plan. Checked before
    // the body lands, so a refused write leaves the workspace untouched.
    let workspace = meta.workspace
    // A work with no workspace takes the session's own when the body arrives:
    // the person asked for the chapter, and the canvas had nowhere to put it
    // (a canvas the agent made, before canvas_open attached one; 2026-10-09).
    // A session-less caller has no cwd to lend — the work must bring its own.
    let attachedWorkspace: string | undefined
    if (content !== undefined && workspace === undefined && session !== undefined) {
      const cwd = this.ctx.get('workingDirectory')?.get?.(session) ?? session.header?.cwd
      const attach = this.canvas?.setWorkspace
      if (cwd !== undefined && attach !== undefined) {
        const attached = await attach.call(this.canvas, { canvasId: meta.id, workspace: cwd, attached: true }, session)
        if (attached.ok) {
          workspace = cwd
          attachedWorkspace = cwd
        }
      }
    }
    if (content !== undefined && workspace === undefined) return { ok: false, error: 'no-workspace' }
    if (content !== undefined && !byUser && request.byPerson !== true) {
      const row = request.n === undefined ? undefined : (await this.readChapters(workId)).find(candidate => candidate.n === request.n)
      if (request.n !== undefined && row === undefined) return { ok: false, error: 'missing' }
      const replanned = plan !== undefined && row?.plan !== undefined && JSON.stringify(plan) !== JSON.stringify(row.plan)
      if (row === undefined || (row.byUser !== true && (row.planConfirmedAt === undefined || replanned))) {
        return { ok: false, error: 'plan-unconfirmed' }
      }
    }

    let feedbackBefore = ''
    let feedbackTurn: number | undefined
    if (content !== undefined && request.n !== undefined && request.byPerson !== true) {
      const row = (await this.readChapters(workId)).find(candidate => candidate.n === request.n)
      if (row !== undefined) feedbackBefore = await this.readChapterBody(meta, row)
      feedbackTurn = this.feedbackTurn(session)
      const guard = await this.guardChapterFeedbackWrite(workId, request.n, session, feedbackBefore)
      if (!guard.ok) return { ok: false, ...(guard.error === undefined ? {} : { error: guard.error }) }
    }

    // The body lands before the registration (F1-2): a write that the fence
    // refuses means NO chapter row — the 空槽登记 bug class is closed by
    // construction.
    if (content !== undefined && workspace !== undefined) {
      const chapters = await this.readChapters(workId)
      const n = request.n ?? chapters.reduce((max, row) => Math.max(max, row.n), 0) + 1
      const target = await this.fs.resolve(join(workspace, meta.title, chapterFileName(n)))
      const resolved = this.resolveFence(session)
      if (resolved === 'denied' || resolved?.mode === 'read-only') return { ok: false, error: 'denied' }
      const policy = resolved === undefined ? undefined : { ...resolved, workspaceRoot: workspace }
      let version: string | undefined
      try {
        version = (await this.fs.stat(target))?.version
      } catch {
        version = undefined
      }
      if (version !== undefined && request.replace !== true) {
        let existing = ''
        try {
          existing = await this.fs.readText(target)
        } catch {
          existing = ''
        }
        if (existing.trim().length > 0) return { ok: false, error: 'body-exists', existingLength: existing.trim().length }
      }
      // The write boundary (see mutateJson): outside the try, so the refusal propagates as itself.
      this.assertAlive('writeChapter')
      try {
        await this.fs.writeText(
          target, content,
          version === undefined
            ? { kind: 'createIfAbsent' }
            : { kind: 'replaceIfVersion', version: FsVersion(version) },
          undefined, policy,
        )
      } catch (error) {
        return { ok: false, error: novelErrorOf(error) }
      }
    }

    // The volume a chapter files under: the one asked for, else (on create)
    // the previous chapter's, else the outline's first. A work without an
    // outline files chapters under nothing, exactly as before.
    const outline = await this.readOutline(workId)
    let volumeId: string | undefined
    if (request.volume !== undefined && request.volume.trim() !== '') {
      volumeId = parseVolumeToken(request.volume, outline.volumes)
      if (volumeId === undefined) return { ok: false, error: 'unknown-volume' }
    }

    let chapter: ChapterRecord | undefined
    const outcome = await this.mutateJson(
      await this.fileTarget(workId, WORK_FILES.chapters), session,
      raw => normalizeChapterTable(raw),
      () => ({ version: 1 as const, chapters: [] }),
      (table, now) => {
        if (request.n !== undefined) {
          const row = table.chapters.find(candidate => candidate.n === request.n && candidate.deletedAt === undefined)
          if (row === undefined) return 'missing'
          const mutable = row as { -readonly [K in keyof ChapterRecord]: ChapterRecord[K] }
          mutable.title = title
          if (plan !== undefined && JSON.stringify(plan) !== JSON.stringify(row.plan)) {
            mutable.plan = plan
            // The delivery indexes the old plan's rows; a new plan has none
            // yet — and the user has not confirmed it.
            delete mutable.delivery
            delete mutable.planConfirmedAt
            if (ask !== undefined) mutable.planAsk = ask
            else delete mutable.planAsk
          }
          if (byUser) mutable.byUser = true
          if (volumeId !== undefined) mutable.volume = volumeId
          mutable.updatedAt = now
          // A session-less gesture lends no id: the row's trail simply gains nothing.
          const sessionId = session === undefined ? undefined : String(session.id)
          if (sessionId !== undefined && !row.sessionIds.includes(sessionId)) (mutable.sessionIds as string[]).push(sessionId)
          chapter = { ...row }
          return table
        }
        const activeRows = table.chapters.filter(row => row.deletedAt === undefined)
        const n = activeRows.reduce((max, row) => Math.max(max, row.n), 0) + 1
        const previous = [...activeRows].sort((a, b) => b.seq - a.seq || b.n - a.n)[0]
        const volume = volumeId ?? previous?.volume ?? outline.volumes[0]?.id
        const created: ChapterRecord = {
          id: `ch_${crypto.randomUUID()}`,
          n,
          seq: request.seq ?? n,
          title,
          file: chapterFileName(n),
          phase: 'planning',
          ...(volume === undefined ? {} : { volume }),
          sessionIds: session === undefined ? [] : [String(session.id)],
          createdAt: now,
          updatedAt: now,
          ...(plan === undefined ? {} : { plan }),
          ...(plan === undefined || ask === undefined ? {} : { planAsk: ask }),
          ...(byUser ? { byUser: true as const } : {}),
        }
        table.chapters.push(created)
        chapter = created
        return table
      },
    )
    if (!outcome.ok || chapter === undefined) return { ok: false, error: outcome.ok ? 'io' : outcome.error }
    if (content !== undefined && request.n !== undefined && feedbackTurn !== undefined) {
      try {
        await this.recordChapterFeedbackWrite(workId, request.n, session, feedbackTurn, feedbackBefore, content)
      } catch (error) {
        this.ctx.logger.warn('canvas-novel: could not record the chapter feedback write', error)
      }
    }
    return { ok: true, chapter, ...(attachedWorkspace === undefined ? {} : { attachedWorkspace }) }
  }

  /* ------------------------------------------------------ chapter feedback */

  private async readFeedback(workId: string): Promise<ChapterFeedbackDoc> {
    const read = await this.readJson(await this.fileTarget(workId, WORK_FILES.chapterFeedback), normalizeChapterFeedback)
    return typeof read === 'object' ? feedbackWithoutChapters(read.data, await this.deletedChapterNumbers(workId)) : emptyChapterFeedback()
  }

  private async mutateFeedback(
    workId: string,
    session: Session | undefined,
    change: (doc: ChapterFeedbackDoc, now: string) => ChapterFeedbackDoc | NovelError,
  ): Promise<Mutation<ChapterFeedbackDoc>> {
    return this.mutateJson(await this.fileTarget(workId, WORK_FILES.chapterFeedback), session, normalizeChapterFeedback, emptyChapterFeedback, change)
  }

  async chapterFeedback(request: { readonly workId: string; readonly n: number }): Promise<ChapterFeedbackResult> {
    this.assertAlive('chapterFeedback')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name', ideas: [], batches: [] }
    const doc = await this.readFeedback(workId)
    return {
      ok: true,
      ideas: activeChapterFeedback(doc, request.n),
      batches: chapterFeedbackBatches(doc, request.n).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }
  }

  async addChapterFeedback(
    request: { readonly workId: string; readonly idea: Omit<ChapterFeedbackIdea, 'id' | 'createdAt'> },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: string; readonly idea?: ChapterFeedbackIdea }> {
    this.assertAlive('addChapterFeedback')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined || request.idea.text.trim() === '' || request.idea.text.length > MAX_FEEDBACK_TEXT || (request.idea.quote?.length ?? 0) > MAX_FEEDBACK_QUOTE) return { ok: false, error: 'invalid-name' }
    let added: ChapterFeedbackIdea | undefined
    const outcome = await this.mutateFeedback(workId, session, (doc, now) => {
      added = { ...request.idea, id: `f${doc.nextIdea}`, createdAt: now }
      return { ...doc, ideas: [...doc.ideas, added], nextIdea: doc.nextIdea + 1 }
    })
    return outcome.ok ? { ok: true, ...(added === undefined ? {} : { idea: added }) } : { ok: false, error: outcome.error }
  }

  async restoreChapterFeedback(request: { readonly workId: string; readonly idea: ChapterFeedbackIdea }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: string }> {
    this.assertAlive('restoreChapterFeedback')
    const workId = normalizeWorkId(request.workId)
    const idea = normalizeChapterFeedback({ version: 1, ideas: [request.idea], batches: [], nextIdea: 1, nextBatch: 1 })?.ideas[0]
    if (workId === undefined || idea === undefined) return { ok: false, error: 'invalid-name' }
    const outcome = await this.mutateFeedback(workId, session, doc => {
      if (doc.ideas.some(row => row.id === idea.id) || doc.batches.some(batch => batch.ideas.some(row => row.id === idea.id))) return 'invalid-name'
      return { ...doc, ideas: [...doc.ideas, idea] }
    })
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error }
  }

  async deleteChapterFeedback(request: { readonly workId: string; readonly n: number; readonly id: string }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: string }> {
    this.assertAlive('deleteChapterFeedback')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    const outcome = await this.mutateFeedback(workId, session, doc => {
      if (!activeChapterFeedback(doc, request.n).some(idea => idea.id === request.id)) return 'missing'
      return { ...doc, ideas: doc.ideas.filter(idea => idea.id !== request.id) }
    })
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error }
  }

  async prepareChapterFeedback(request: { readonly workId: string; readonly n: number }, session: Session | undefined): Promise<ChapterFeedbackPrepareResult> {
    this.assertAlive('prepareChapterFeedback')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined || session === undefined) return { ok: false, error: 'invalid-name' }
    const [read, meta] = await Promise.all([this.readChapter({ workId, n: request.n }), this.readWorkMeta(workId)])
    if (!read.ok || read.chapter === undefined || meta === undefined) return { ok: false, error: read.error ?? 'missing' }
    const baseBodyHash = bodyFingerprint(read.body ?? '') ?? ''
    let prepared: ChapterFeedbackBatch | undefined
    let failure: string | undefined
    const outcome = await this.mutateFeedback(workId, session, (doc, now) => {
      const ideas = activeChapterFeedback(doc, request.n)
      if (ideas.length === 0) {
        failure = 'empty'
        return 'invalid-name'
      }
      prepared = {
        id: `fb${doc.nextBatch}`,
        sessionId: String(session.id),
        canvasId: workId,
        chapter: request.n,
        chapterTitle: read.chapter!.title.replace(new RegExp(`^第\\s*${request.n}\\s*章[\\s·:：]*`), '').trim() || read.chapter!.title,
        ideas,
        baseBodyHash,
        status: 'drafted',
        createdAt: now,
      }
      return { ...doc, batches: [...doc.batches, prepared], nextBatch: doc.nextBatch + 1 }
    })
    if (!outcome.ok || prepared === undefined) return { ok: false, error: failure ?? (outcome.ok ? 'io' : outcome.error) }
    return { ok: true, batchId: prepared.id, text: formatChapterFeedbackRequest(meta.title, prepared.chapterTitle, request.n, prepared.ideas) }
  }

  async recallChapterFeedback(request: { readonly workId: string; readonly n: number; readonly batchId: string }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: string }> {
    this.assertAlive('recallChapterFeedback')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined || session === undefined) return { ok: false, error: 'invalid-name' }
    let failure: string | undefined
    const outcome = await this.mutateFeedback(workId, session, doc => {
      const batch = doc.batches.find(row => row.id === request.batchId && row.sessionId === String(session.id) && row.chapter === request.n && row.status !== 'archived')
      if (batch === undefined) {
        failure = 'missing'
        return 'missing'
      }
      if (batch.write !== undefined && batch.status !== 'drafted') {
        failure = 'already-written'
        return 'invalid-name'
      }
      this.feedbackCandidates.delete(batch.id)
      return { ...doc, batches: doc.batches.filter(row => row.id !== batch.id) }
    })
    return outcome.ok ? { ok: true } : { ok: false, error: failure ?? outcome.error }
  }

  private feedbackTurn(session: unknown): number | undefined {
    try {
      const events = (session as { snapshotEvents?: () => readonly { type: string; turn?: unknown; data?: { turn?: unknown } }[] } | undefined)?.snapshotEvents?.()
      if (events === undefined) return undefined
      for (let index = events.length - 1; index >= 0; index -= 1) {
        const event = events[index]!
        if (event.type !== 'turn/start') continue
        const turn = event.data?.turn ?? event.turn
        if (typeof turn === 'number' && Number.isInteger(turn) && turn > 0) return turn
      }
    } catch { /* A session without an event log cannot correlate a batch. */ }
    return undefined
  }

  private async matchChapterFeedback(workId: string, session: Session): Promise<void> {
    const turn = this.feedbackTurn(session)
    if (turn === undefined) return
    const key = `${String(session.id)}:${turn}`
    const turnText = this.feedbackTurnTexts.get(key)
    if (turnText === undefined) return
    const doc = await this.readFeedback(workId)
    const candidates = doc.batches.filter(batch => batch.sessionId === String(session.id) && batch.status === 'drafted' && chapterFeedbackSubmissionMatches(turnText, this.feedbackCandidates.get(batch.id) ?? ''))
    for (const batch of candidates) {
      const submittedText = this.feedbackCandidates.get(batch.id)!
      await this.mutateFeedback(workId, session, (current, now) => ({
        ...current,
        batches: current.batches.map(row => {
          if (row.id !== batch.id || row.status !== 'drafted') return row
          const next = { ...row, status: row.write?.turn === turn ? 'written' as const : 'sent' as const, turn, submittedText, submittedAt: now }
          delete next.notice
          return next
        }),
      }))
    }
    const outcome = this.feedbackTurnOutcomes.get(key)
    if (candidates.length > 0 && outcome !== undefined) await this.finishChapterFeedbackTurn(session, turn, outcome)
  }

  async observeChapterFeedbackSubmission(session: Session, text: string): Promise<void> {
    const turn = this.feedbackTurn(session)
    if (turn === undefined || text.trim() === '') return
    this.rememberFeedbackTurn(this.feedbackTurnTexts, `${String(session.id)}:${turn}`, text)
    const work = await this.boundWork(String(session.id))
    if (work !== undefined) await this.matchChapterFeedback(work.id, session)
  }

  async submitChapterFeedbackCandidate(request: { readonly workId: string; readonly batchId: string; readonly text: string }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: string }> {
    this.assertAlive('submitChapterFeedbackCandidate')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined || session === undefined || request.text.trim() === '') return { ok: false, error: 'invalid-name' }
    const doc = await this.readFeedback(workId)
    const batch = doc.batches.find(row => row.id === request.batchId && row.sessionId === String(session.id) && row.status === 'drafted')
    if (batch === undefined) return { ok: false, error: 'missing' }
    this.feedbackCandidates.set(batch.id, request.text)
    await this.matchChapterFeedback(workId, session)
    return { ok: true }
  }

  private async guardChapterFeedbackWrite(workId: string, n: number, session: Session | undefined, before: string): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    if (session === undefined) return { ok: true }
    const turn = this.feedbackTurn(session)
    if (turn === undefined) return { ok: true }
    await this.matchChapterFeedback(workId, session)
    const doc = await this.readFeedback(workId)
    const batch = doc.batches.find(row => row.sessionId === String(session.id) && row.chapter === n && (row.status === 'sent' || row.status === 'written') && row.turn === turn)
    if (batch === undefined) return { ok: true }
    const expected = batch.write?.bodyHash ?? batch.baseBodyHash
    if ((bodyFingerprint(before) ?? '') === expected) return { ok: true }
    await this.mutateFeedback(workId, session, current => ({
      ...current,
      batches: current.batches.map(row => row.id === batch.id ? { ...row, notice: 'stale' as const } : row),
    }))
    return { ok: false, error: 'stale' }
  }

  private async recordChapterFeedbackWrite(workId: string, n: number, session: Session | undefined, turn: number, before: string, content: string, batchId?: string): Promise<void> {
    if (session === undefined || before === content) return
    const doc = await this.readFeedback(workId)
    const bodyHash = bodyFingerprint(content) ?? ''
    for (const batch of doc.batches.filter(row => row.sessionId === String(session.id) && row.chapter === n && row.status !== 'archived' && (batchId === undefined || row.id === batchId))) {
      if (batch.status !== 'drafted' && batch.turn !== turn) continue
      await this.mutateFeedback(workId, session, (current, now) => ({
        ...current,
        batches: current.batches.map(row => {
          if (row.id !== batch.id || row.status === 'archived') return row
          const next = {
            ...row,
            status: row.status === 'drafted' ? 'drafted' as const : 'written' as const,
            write: { turn, at: now, bodyHash, words: content.replace(/\s+/g, '').length },
          }
          delete next.notice
          return next
        }),
      }))
    }
  }

  private async captureDirectChapterFeedbackWrite(workId: string, batch: ChapterFeedbackBatch, session: Session, turn: number): Promise<void> {
    if (batch.write !== undefined) return
    const meta = await this.readWorkMeta(workId)
    if (meta?.workspace === undefined) return
    const chapter = (await this.readChapters(workId)).find(row => row.n === batch.chapter)
    if (chapter === undefined) return
    const content = await this.readChapterBody(meta, chapter)
    if ((bodyFingerprint(content) ?? '') === batch.baseBodyHash) return
    const file = chapterFileName(batch.chapter)
    const paths = [`${meta.title}/${file}`, join(meta.workspace, meta.title, file)]
    const events = session.snapshotEvents() as unknown as Parameters<typeof hasChapterFeedbackDirectWrite>[0]
    if (!hasChapterFeedbackDirectWrite(events, turn, paths)) return
    await this.recordChapterFeedbackWrite(workId, batch.chapter, session, turn, batch.baseBodyHash, content, batch.id)
  }

  async finishChapterFeedbackTurn(session: Session, turn: number, outcome: 'completed' | 'interrupted'): Promise<void> {
    this.rememberFeedbackTurn(this.feedbackTurnOutcomes, `${String(session.id)}:${turn}`, outcome)
    const work = await this.boundWork(String(session.id))
    if (work === undefined) return
    const workId = normalizeWorkId(work.id)
    if (workId === undefined) return
    const doc = await this.readFeedback(workId)
    const touched = doc.batches.filter(batch => batch.sessionId === String(session.id) && batch.turn === turn && batch.status !== 'archived')
    if (touched.length === 0) return
    if (outcome === 'completed') {
      for (const batch of touched) {
        try {
          await this.captureDirectChapterFeedbackWrite(workId, batch, session, turn)
        } catch (error) {
          this.ctx.logger.warn('canvas-novel: could not capture a direct chapter write', error)
        }
      }
    }
    await this.mutateFeedback(workId, session, (current, now) => ({
      ...current,
      batches: current.batches.map(batch => {
        if (!touched.some(row => row.id === batch.id)) return batch
        this.feedbackCandidates.delete(batch.id)
        if (outcome === 'completed' && batch.status === 'written' && batch.write?.turn === turn) {
          const next = { ...batch, status: 'archived' as const, completedAt: now }
          delete next.notice
          return next
        }
        if (outcome === 'completed') return batch.notice === 'stale' ? batch : { ...batch, notice: 'no-write' as const }
        const next = { ...batch, status: 'sent' as const, notice: 'interrupted' as const }
        delete next.write
        return next
      }),
    }))
  }

  /* -------------------------------------------------------------- outline */

  /** The work's outline (an empty one before anything was proposed; a corrupt file reads empty and is never rewritten). */
  async readOutline(workId: string): Promise<OutlineDoc> {
    this.assertAlive('readOutline')
    const id = normalizeWorkId(workId)
    if (id === undefined) return emptyOutline()
    const read = await this.readJson(await this.fileTarget(id, WORK_FILES.outline), raw => normalizeOutline(raw))
    return typeof read === 'object' ? read.data : emptyOutline()
  }

  /**
   * The model's outline proposal: sheet fields merge over the pending
   * proposal (absent ones keep), a volume list replaces the proposed one
   * (volumes matched to the adopted ones by title keep their ids, so the
   * chapters filed under them stay put), sketches merge by chapter number.
   * Nothing counts until the user adopts it ({@link decideOutline}). The
   * protagonist must be a character card (its ref, name or id).
   * @param request - work id and the parts proposed.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the fresh outline, or the failure code.
   */
  async proposeOutline(
    request: { readonly workId: string; readonly sheet?: unknown; readonly volumes?: unknown; readonly sketches?: unknown; readonly rationale?: unknown },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly outline?: OutlineDoc }> {
    this.assertAlive('proposeOutline')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    let sheet: OutlineSheet = normalizeSheet(request.sheet)
    if (sheet.protagonist !== undefined) {
      const entries = await this.readEntries(workId)
      const handle = entries === undefined ? undefined : this.resolveCard(entries, sheet.protagonist, 'character')
      if (handle?.role !== 'character') return { ok: false, error: 'unknown-protagonist' }
      sheet = { ...sheet, protagonist: handle.cardId }
    }
    const volumes = Array.isArray(request.volumes) ? normalizeVolumes(request.volumes) : undefined
    const sketches = normalizeSketches(request.sketches)
    const rationale = cleanText(request.rationale, 500)
    if (Object.keys(sheet).length === 0 && volumes === undefined && sketches.length === 0) return { ok: false, error: 'invalid-name' }
    let outline: OutlineDoc | undefined
    const outcome = await this.mutateJson(
      await this.fileTarget(workId, WORK_FILES.outline), session,
      raw => normalizeOutline(raw),
      () => emptyOutline(),
      (doc, now) => {
        const was = doc.proposal
        const ided = volumes === undefined ? undefined : assignVolumeIds(volumes, doc.volumes)
        const mergedSketches = new Map((was?.sketches ?? []).map(row => [row.n, row.line]))
        for (const row of sketches) mergedSketches.set(row.n, row.line)
        const mergedSheet = { ...was?.sheet, ...sheet, ...(sheet.length === undefined ? {} : { length: { ...was?.sheet?.length, ...sheet.length } }) }
        const proposal: OutlineProposal = {
          ...(Object.keys(mergedSheet).length === 0 ? {} : { sheet: mergedSheet }),
          ...(ided ?? was?.volumes) === undefined ? {} : { volumes: ided ?? was!.volumes! },
          ...(mergedSketches.size === 0 ? {} : { sketches: [...mergedSketches].sort((a, b) => a[0] - b[0]).map(([n, line]) => ({ n, line })) }),
          ...((rationale ?? was?.rationale) === undefined ? {} : { rationale: rationale ?? was!.rationale! }),
          at: now,
        }
        outline = { ...doc, proposal }
        return outline
      },
    )
    if (!outcome.ok || outline === undefined) return { ok: false, error: outcome.ok ? 'io' : outcome.error }
    return { ok: true, outline }
  }

  /**
   * The 对账's memory half (2026-11-01): this chapter's events onto the
   * timeline (in story time, after the event the subagent names), the
   * future events it advanced / realized / failed, the preconditions it met,
   * and what characters came to believe and intend. Every row carries a
   * quote the text must hold. A re-对账 replaces this chapter's rows; a
   * realized event's bound ideas are marked 已写入.
   */
  private async importMemory(
    workId: string, n: number, payload: ExtractPayload, body: string, entries: WorkEntries,
    newCharacterIds: ReadonlyMap<string, string>, dropped: ImportDrop[], session: Session | undefined,
  ): Promise<NonNullable<ImportReport['memory']>> {
    const quote = (raw: unknown): string | undefined => {
      const evidence = cleanText(raw, EVIDENCE_MAX)
      return evidenceInBody(body, evidence) ? evidence : undefined
    }
    const character = (token: unknown): string | undefined => {
      const named = newCharacterIds.get(cleanText(token, 80) ?? '')
      if (named !== undefined) return named
      const handle = this.resolveCard(entries, token, 'character')
      return handle?.role === 'character' ? handle.cardId : undefined
    }
    const cardsOf = (raw: unknown, role: EntryRole): string[] => (Array.isArray(raw) ? raw : refTokensOf(raw))
      .map(token => role === 'character' ? character(token) : this.resolveCard(entries, token, role)?.cardId)
      .filter((cardId): cardId is string => cardId !== undefined)
    const result = { events: 0, advanced: [] as string[], happened: [] as string[], failed: [] as string[], preconditions: 0, beliefs: 0, intents: 0 }
    const realized: string[] = []
    await this.mutateJson(await this.fileTarget(workId, WORK_FILES.timeline), session, raw => normalizeTimeline(raw), () => emptyTimeline(), (doc, now) => {
      // A re-对账 supersedes this chapter's own rows and touches.
      let events: StoryEvent[] = doc.events
        .filter(event => !(event.status === 'happened' && event.source === undefined && event.chapters?.length === 1 && event.chapters[0] === n && event.evidence !== undefined))
        .map(event => {
          const touched = event.touched?.filter(c => c !== n)
          const pre = event.pre?.map(row => row.met === n ? { text: row.text } : row)
          return normalizeEvent({ ...event, touched, pre })!
        })
      let next = doc.next
      for (const raw of payload.events ?? []) {
        const title = cleanText(raw.title, 200)
        const evidence = quote(raw.evidence_in_text)
        if (title === undefined) continue
        if (evidence === undefined) { dropped.push({ kind: 'event', reason: evidenceMiss(raw.evidence_in_text), ref: title.slice(0, 30) }); continue }
        const after = cleanText(raw.after, 40)
        if (after !== undefined && !events.some(event => event.id === after)) {
          dropped.push({ kind: 'event', reason: 'id-not-in-ledger', ref: `${title.slice(0, 30)}（after=${after}）` })
          continue
        }
        const backstory = raw.backstory === true
        const sameChapter = events.filter(event => event.chapters?.includes(n) && event.status === 'happened' && event.backstory !== true)
        const anchorId = sameChapter.at(-1)?.id
          ?? [...events].filter(event => event.status === 'happened' && event.backstory !== true && (event.chapters?.[0] ?? 0) < n).sort((a, b) => a.order - b.order).at(-1)?.id
        const order = after !== undefined ? orderAfter(events, after) : backstory ? orderBackstory(events) : orderAfter(events, anchorId)
        const event = normalizeEvent({
          id: `e${next}`, title, status: 'happened', order, chapters: [n], evidence, backstory,
          when: cleanText(raw.when, 60), who: cardsOf(raw.people, 'character'), places: cardsOf(raw.places, 'world'), since: n, createdAt: now,
        })
        if (event === undefined) continue
        events = [...events, event]
        next += 1
        result.events += 1
      }
      for (const raw of payload.event_progress ?? []) {
        const eventId = cleanText(raw.event_id, 40)
        const evidence = quote(raw.evidence_in_text)
        const target = events.find(event => event.id === eventId)
        if (target === undefined || evidence === undefined) { dropped.push({ kind: 'event', reason: evidence === undefined ? evidenceMiss(raw.evidence_in_text) : 'id-not-in-ledger', ref: String(eventId ?? '?') }); continue }
        const kind = raw.kind === 'happened' ? 'happened' : raw.kind === 'failed' ? 'failed' : 'advanced'
        const touched = [...new Set([...(target.touched ?? []), n])]
        const changed = kind === 'advanced'
          ? { ...target, touched }
          : { ...target, touched, status: kind, chapters: [...new Set([...(target.chapters ?? []), n])], evidence }
        events = events.map(event => event.id === target.id ? normalizeEvent(changed)! : event)
        result[kind === 'advanced' ? 'advanced' : kind].push(target.title)
        if (kind === 'happened') realized.push(target.id)
      }
      for (const raw of payload.preconditions_met ?? []) {
        const eventId = cleanText(raw.event_id, 40)
        const index = typeof raw.index === 'number' ? raw.index : Number(raw.index)
        const target = events.find(event => event.id === eventId)
        const row = target?.pre?.[index - 1]
        if (target === undefined || row === undefined || quote(raw.evidence_in_text) === undefined) continue
        events = events.map(event => event.id === target.id ? normalizeEvent({ ...event, pre: event.pre!.map((item, i) => i === index - 1 ? { ...item, met: n } : item) })! : event)
        result.preconditions += 1
      }
      return { ...doc, events, next }
    })
    // Foreshadow reveals advance through the mention journal already; a realized reveal needs nothing here.
    const minds: Record<string, unknown>[] = []
    const now = new Date().toISOString()
    for (const raw of payload.beliefs ?? []) {
      const characterId = character(raw.character_id)
      const text = cleanText(raw.belief, 300)
      const evidence = quote(raw.evidence_in_text)
      if (characterId === undefined || text === undefined || evidence === undefined) continue
      const source = BELIEF_SOURCES.find(candidate => candidate === raw.source) ?? '亲历'
      const from = cleanText(raw.from, 80)
      minds.push({ characterId, chapter: n, kind: 'belief', text, source, ...(from === undefined ? {} : { from }), evidence, createdAt: now })
      result.beliefs += 1
    }
    for (const raw of payload.intents ?? []) {
      const characterId = character(raw.character_id)
      const text = cleanText(raw.intent, 300)
      const evidence = quote(raw.evidence_in_text)
      if (characterId === undefined || text === undefined || evidence === undefined) continue
      minds.push({ characterId, chapter: n, kind: 'intent', text, evidence, createdAt: now })
      result.intents += 1
    }
    await this.appendJsonl(await this.fileTarget(workId, WORK_FILES.minds), session, minds, record => record['chapter'] === n && record['origin'] !== 'manual')
    if (realized.length > 0) {
      await this.mutateJson(await this.fileTarget(workId, WORK_FILES.ideas), session, raw => normalizeIdeas(raw), undefined, doc => ({
        ...doc, ideas: doc.ideas.map(idea => idea.eventId !== undefined && realized.includes(idea.eventId) && idea.writtenIn === undefined ? { ...idea, writtenIn: n } : idea),
      }))
    }
    return result
  }

  /* ------------------------------------------------------------ timeline */

  /** The timeline file as stored (no derived reveals). */
  async readTimeline(workId: string): Promise<TimelineDoc> {
    this.assertAlive('readTimeline')
    const id = normalizeWorkId(workId)
    if (id === undefined) return emptyTimeline()
    const read = await this.readJson(await this.fileTarget(id, WORK_FILES.timeline), raw => normalizeTimeline(raw))
    return typeof read === 'object' ? timelineWithoutChapters(read.data, await this.deletedChapterNumbers(id)) : emptyTimeline()
  }

  /**
   * Every event, the foreshadows' reveals included: a foreshadow card is a
   * reveal event (`fs:<cardId>`) whose window is the start of its reveal
   * volume, whose touches are its mention chapters, whose value is its star.
   * A resolved one has happened, at the chapter that resolved it.
   */
  async allEvents(workId: string): Promise<{ readonly events: readonly StoryEvent[]; readonly current: number; readonly doc: TimelineDoc }> {
    const doc = await this.readTimeline(workId)
    const entries = await this.readEntries(workId)
    if (entries === undefined) return { events: doc.events, current: 0, doc }
    const outline = await this.readOutline(workId)
    const mentions = await this.listMentions({ workId })
    const starts: number[] = []
    let next = 1
    for (const volume of outline.volumes) { starts.push(next); next += volume.chapters ?? 0 }
    const reveals = entries.foreshadows.filter(view => view.cardStatus !== 'archived' && view.state !== '已放弃').map((view, index): StoryEvent => {
      const volumeIndex = view.reveal === undefined || view.reveal.kind === 'chapter' ? undefined
        : view.reveal.kind === 'final' ? outline.volumes.length : view.reveal.index
      const windowChapter = volumeIndex === undefined ? undefined : starts[volumeIndex - 1]
      const resolved = mentions.filter(m => m.foreshadowId === view.cardId && m.kind === 'resolved').map(m => m.chapter)
      return {
        id: `fs:${view.cardId}`, title: `揭晓：${view.question}`, order: 1_000_000 + index,
        status: view.state === '已揭晓' ? 'happened' : 'preset', source: '揭晓', foreshadowId: view.cardId,
        value: view.starred ? 1 : 0.7, valueWhy: view.starred ? '你加了星的伏笔' : '伏笔',
        ...(view.reveal === undefined ? {} : { window: revealText(view.reveal) }),
        ...(windowChapter === undefined || windowChapter < 1 ? {} : { windowChapter }),
        ...(view.mentionChapters === undefined ? {} : { touched: view.mentionChapters }),
        ...(view.plantedAt === undefined ? {} : { since: view.plantedAt }),
        ...(resolved.length === 0 ? {} : { chapters: [resolved[resolved.length - 1]!] }),
        createdAt: '',
      }
    })
    return { events: [...doc.events, ...reveals], current: entries.currentChapter, doc }
  }

  /**
   * The agent's (or the person's) event write: a new event, or changes to one.
   * Characters and settings resolve by ref or name; `after` / `before` place it
   * in story time (`before: "first"` moves it to the opening). A new backstory
   * without an explicit position joins the backstory group. `delete` removes a stored event.
   * @returns the event's id, or the failure code (`unknown` names handles no card answers).
   */
  async writeEvent(
    request: {
      readonly workId: string; readonly id?: string; readonly title?: string; readonly when?: string; readonly status?: string
      readonly source?: string; readonly who?: unknown; readonly places?: unknown; readonly value?: unknown; readonly valueWhy?: string
      readonly window?: string; readonly windowChapter?: unknown; readonly pre?: unknown; readonly causes?: unknown; readonly after?: string; readonly before?: string
      readonly chapters?: unknown; readonly evidence?: string; readonly backstory?: unknown; readonly delete?: boolean
    },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly id?: string; readonly unknown?: readonly string[] }> {
    this.assertAlive('writeEvent')
    const workId = normalizeWorkId(request.workId)
    const entries = workId === undefined ? undefined : await this.readEntries(workId)
    if (workId === undefined || entries === undefined) return { ok: false, error: 'missing' }
    const unknown: string[] = []
    const cards = (raw: unknown, role: EntryRole): string[] | undefined => {
      if (raw === undefined) return undefined
      const tokens = Array.isArray(raw) ? raw : refTokensOf(raw)
      const out: string[] = []
      for (const token of tokens) {
        const handle = this.resolveCard(entries, token, role)
        if (handle === undefined) unknown.push(String(token))
        else if (!out.includes(handle.cardId)) out.push(handle.cardId)
      }
      return out
    }
    const who = cards(request.who, 'character')
    const places = cards(request.places, 'world')
    if (unknown.length > 0) return { ok: false, error: 'invalid-name', unknown }
    const status = (['happened', 'planned', 'preset', 'hidden', 'failed'] as const).find(candidate => candidate === request.status)
    const source = FUTURE_SOURCES.find(candidate => candidate === request.source)
    const value = typeof request.value === 'number' ? request.value : typeof request.value === 'string' && request.value.trim() !== '' ? Number(request.value) : undefined
    const windowChapter = typeof request.windowChapter === 'number' ? request.windowChapter : typeof request.windowChapter === 'string' ? Number(request.windowChapter) : undefined
    const pre = Array.isArray(request.pre)
      ? request.pre.map(row => typeof row === 'string' ? { text: row } : row).filter((row): row is EventPrecondition => typeof row === 'object' && row !== null && typeof (row as EventPrecondition).text === 'string')
      : undefined
    const causes = Array.isArray(request.causes) ? request.causes.map(String) : undefined
    const chapters = Array.isArray(request.chapters) ? request.chapters.map(Number).filter(n => Number.isInteger(n) && n > 0) : undefined
    let written: string | undefined
    const outcome = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.timeline), session, raw => normalizeTimeline(raw), () => emptyTimeline(), (doc, now) => {
      if (request.delete === true) {
        if (request.id === undefined || !doc.events.some(event => event.id === request.id)) return 'missing'
        written = request.id
        return { ...doc, events: doc.events.filter(event => event.id !== request.id) }
      }
      const was = request.id === undefined ? undefined : doc.events.find(event => event.id === request.id)
      if (request.id !== undefined && was === undefined) return 'missing'
      const title = cleanText(request.title, 200) ?? was?.title
      if (title === undefined) return 'invalid-name'
      const id = was?.id ?? `e${doc.next}`
      const backstory = request.backstory === true || request.backstory === 'true' ? true : request.backstory === false || request.backstory === 'false' ? undefined : was?.backstory
      const others = doc.events.filter(event => event.id !== id)
      if (request.after !== undefined && request.before !== undefined) return 'invalid-name'
      if (request.after !== undefined && !others.some(event => event.id === request.after)) return 'invalid-name'
      if (request.before !== undefined && request.before !== 'first' && !others.some(event => event.id === request.before)) return 'invalid-name'
      const nextStatus = status ?? was?.status ?? 'preset'
      const order = request.after !== undefined ? orderAfter(others, request.after)
        : request.before !== undefined ? orderBefore(others, request.before === 'first' ? undefined : request.before)
          : was?.order ?? (backstory === true && (nextStatus === 'happened' || nextStatus === 'failed') ? orderBackstory(others) : orderAfter(others, undefined))
      const merged = normalizeEvent({
        ...was,
        backstory,
        id, title,
        status: nextStatus,
        order,
        ...(cleanText(request.when, 60) === undefined ? {} : { when: cleanText(request.when, 60) }),
        ...(source === undefined ? {} : { source }),
        ...(who === undefined ? {} : { who }),
        ...(places === undefined ? {} : { places }),
        ...(value === undefined || !Number.isFinite(value) ? {} : { value }),
        ...(cleanText(request.valueWhy, 200) === undefined ? {} : { valueWhy: cleanText(request.valueWhy, 200) }),
        ...(cleanText(request.window, 60) === undefined ? {} : { window: cleanText(request.window, 60) }),
        ...(windowChapter === undefined || !Number.isFinite(windowChapter) ? {} : { windowChapter }),
        ...(pre === undefined ? {} : { pre }),
        ...(causes === undefined ? {} : { causes }),
        ...(chapters === undefined ? {} : { chapters }),
        ...(cleanText(request.evidence, 120) === undefined ? {} : { evidence: cleanText(request.evidence, 120) }),
        since: was?.since ?? entries.currentChapter,
        createdAt: was?.createdAt ?? now,
      })
      if (merged === undefined) return 'invalid-name'
      written = id
      return { ...doc, events: was === undefined ? [...doc.events, merged] : doc.events.map(event => event.id === id ? merged : event), next: was === undefined ? doc.next + 1 : doc.next }
    })
    if (!outcome.ok || written === undefined) return { ok: false, error: outcome.ok ? 'io' : outcome.error }
    return { ok: true, id: written }
  }

  /** The person's pins on the next chapter's recall (优先推进 / 本章屏蔽). */
  async setRecallPins(request: { readonly workId: string; readonly chapter: number; readonly prefer: readonly string[]; readonly block: readonly string[] }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    this.assertAlive('setRecallPins')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'missing' }
    const pins: RecallPins = { chapter: request.chapter, prefer: [...new Set(request.prefer)].slice(0, 20), block: [...new Set(request.block)].slice(0, 40) }
    const outcome = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.timeline), session, raw => normalizeTimeline(raw), () => emptyTimeline(), doc => ({ ...doc, pins }))
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error }
  }

  /**
   * Recall for the next chapter: the candidates, with the person's pins
   * applied when they were set for this chapter.
   * @param request - work id and the chapter being planned (default: the next one).
   */
  async recallFor(request: { readonly workId: string; readonly chapter?: number }): Promise<{ readonly chapter: number; readonly candidates: readonly Candidate[]; readonly events: readonly StoryEvent[]; readonly current: number }> {
    const { events, current, doc } = await this.allEvents(request.workId)
    const chapter = request.chapter ?? current + 1
    const pins = doc.pins?.chapter === chapter ? doc.pins : undefined
    const hero = (await this.readOutline(request.workId)).sheet.protagonist
    const candidates = recall(events, chapter - 1, {
      ...(pins === undefined ? {} : { prefer: pins.prefer, block: pins.block }),
      ...(hero === undefined ? {} : { pov: hero }),
    })
    return { chapter, candidates, events, current }
  }

  /* --------------------------------------------------------------- ideas */

  async readIdeas(workId: string): Promise<IdeasDoc> {
    const id = normalizeWorkId(workId)
    if (id === undefined) return emptyIdeas()
    const read = await this.readJson(await this.fileTarget(id, WORK_FILES.ideas), raw => normalizeIdeas(raw))
    return typeof read === 'object' ? ideasWithoutChapters(read.data, await this.deletedChapterNumbers(id)) : emptyIdeas()
  }

  /**
   * One change to the ideas: add (text), delete (id), or bind / unbind (id, eventId or null).
   * @returns the idea's id, or the failure code.
   */
  async changeIdea(
    request: { readonly workId: string; readonly add?: string; readonly id?: string; readonly delete?: boolean; readonly eventId?: string | null },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly id?: string }> {
    this.assertAlive('changeIdea')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'missing' }
    let id: string | undefined
    const outcome = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.ideas), session, raw => normalizeIdeas(raw), () => emptyIdeas(), (doc, now) => {
      const text = cleanText(request.add, 4000)
      if (text !== undefined) {
        id = `i${doc.next}`
        return { ...doc, ideas: [...doc.ideas, { id, text, createdAt: now }], next: doc.next + 1 }
      }
      const was = doc.ideas.find(idea => idea.id === request.id)
      if (was === undefined) return 'missing'
      id = was.id
      if (request.delete === true) return { ...doc, ideas: doc.ideas.filter(idea => idea.id !== was.id) }
      if (request.eventId === undefined) return 'invalid-name'
      const { eventId: _old, ...rest } = was
      const next: Idea = request.eventId === null ? rest : { ...rest, eventId: request.eventId }
      return { ...doc, ideas: doc.ideas.map(idea => idea.id === was.id ? next : idea) }
    })
    return outcome.ok && id !== undefined ? { ok: true, id } : { ok: false, error: outcome.ok ? 'io' : outcome.error }
  }

  /* --------------------------------------------------------- the graph */

  /**
   * The book as a graph (graph.ts), computed from the data: chapters,
   * settings, characters, relations, foreshadows, events and ideas, and the
   * references between them. `written` holds the chapters that have text.
   */
  async bookGraph(workId: string): Promise<{ readonly graph: BookGraph; readonly written: ReadonlySet<number>; readonly entries: WorkEntries } | undefined> {
    const entries = await this.readEntries(workId)
    if (entries === undefined) return undefined
    const id = entries.board.id
    const [rows, { events }, ideas, mentions] = await Promise.all([
      this.listChapters({ workId: id }), this.allEvents(id), this.readIdeas(id), this.listMentions({ workId: id }),
    ])
    const cards = new Map(entries.board.cards.map(card => [card.id, card]))
    const refs = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' && value !== '' ? [value] : []
    const resolve = (token: string | undefined, role: EntryRole): string | undefined => token === undefined ? undefined : this.resolveCard(entries, token, role)?.cardId
    const nameOf = (cardId: string): string => entries.characters.find(view => view.cardId === cardId)?.name ?? cardId
    const input: GraphInput = {
      chapters: rows.map(row => ({
        id: chapterIdentity(row.chapter),
        n: row.chapter.n,
        title: row.chapter.title,
        written: row.phase !== 'planning',
        ...(row.chapter.settings === undefined ? {} : { settings: row.chapter.settings }),
        uses: (row.chapter.plan?.uses ?? []).map(token => resolve(token, 'world')).filter((item): item is string => item !== undefined),
        advances: row.chapter.plan?.advances ?? [],
        cast: [...(row.chapter.plan?.cast ?? []).map(member => member.who), ...(row.chapter.plan?.pov === undefined ? [] : [row.chapter.plan.pov])]
          .map(token => resolve(token, 'character')).filter((item): item is string => item !== undefined),
      })),
      settings: entries.rules.filter(view => view.role === 'world' && view.status !== 'archived').map(view => ({
        id: view.cardId, name: view.name ?? view.ref, ...(view.parents === undefined ? {} : { parents: view.parents }), ...(view.base === undefined ? {} : { base: view.base }),
      })),
      characters: entries.characters.filter(view => view.cardStatus !== 'archived').map(view => ({
        id: view.cardId, name: view.name, factions: refs(cards.get(view.cardId)?.fields?.['faction']), homes: refs(cards.get(view.cardId)?.fields?.['home']),
      })),
      relations: entries.relations.filter(view => view.cardStatus !== 'archived').map(view => ({ id: view.cardId, name: view.pair.map(nameOf).join(' × '), pair: view.pair })),
      foreshadows: entries.foreshadows.filter(view => view.cardStatus !== 'archived').map(view => ({
        id: view.cardId, name: view.question, chapters: [...new Set(mentions.filter(entry => entry.foreshadowId === view.cardId).map(entry => entry.chapter))],
      })),
      events: events.map(event => ({
        id: event.id, title: event.title,
        ...(event.chapters === undefined ? {} : { chapters: event.chapters }),
        ...(event.places === undefined ? {} : { places: event.places }),
        ...(event.who === undefined ? {} : { who: event.who }),
        ...(event.causes === undefined ? {} : { causes: event.causes }),
        ...(event.foreshadowId === undefined ? {} : { foreshadowId: event.foreshadowId }),
      })),
      ideas: ideas.ideas.map(idea => ({ id: idea.id, text: idea.text, ...(idea.eventId === undefined ? {} : { eventId: idea.eventId }) })),
    }
    const written = new Set(rows.filter(row => row.phase !== 'planning').map(row => row.chapter.n))
    return { graph: buildGraph(input), written, entries }
  }

  /** What deleting one node does, before it is done. */
  async deletePreview(request: { readonly workId: string; readonly node: string }): Promise<DeleteImpact | undefined> {
    this.assertAlive('deletePreview')
    const built = await this.bookGraph(request.workId)
    return built === undefined ? undefined : deleteImpact(built.graph, request.node, built.written)
  }

  /**
   * Delete one node and make the fixes the rules allow at once: a child
   * setting moves up, a relation of a deleted person goes too, references
   * from events and people are cleared, ideas come off a deleted event.
   * Written chapters are never changed here; they are what 待对齐 asks about.
   * A chapter cannot be deleted this way.
   */
  async deleteNode(request: { readonly workId: string; readonly node: string }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly impact?: DeleteImpact }> {
    this.assertAlive('deleteNode')
    return this.withWorkLock(request.workId, () => this.deleteNodeLocked(request, session))
  }

  private async deleteNodeLocked(request: { readonly workId: string; readonly node: string }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly impact?: DeleteImpact }> {
    const built = await this.bookGraph(request.workId)
    if (built === undefined) return { ok: false, error: 'missing' }
    const { graph, written, entries } = built
    const impact = deleteImpact(graph, request.node, written)
    if (impact === undefined || impact.node.kind === 'chapter') return { ok: false, error: 'missing' }
    const workId = entries.board.id
    const canvas = this.canvas
    const isCard = impact.node.kind !== 'event' && impact.node.kind !== 'idea'
    if (isCard && canvas?.deleteCard === undefined) return { ok: false, error: 'unsupported' }
    const cardOf = (id: string): NovelCardView | undefined => entries.board.cards.find(card => card.id === id)
    const without = (value: unknown, id: string): string[] => (Array.isArray(value) ? value : []).filter((item): item is string => typeof item === 'string' && item !== id)
    // Cards first: move children up, clear a person's faction / home, a faction's base.
    for (const fix of impact.auto) {
      const card = cardOf(fix.id)
      if (card === undefined) continue
      if (fix.kind === 'move-up') {
        await canvas!.patchCard({ canvasId: workId, cardId: card.id, fields: { ...card.fields, parent: [...fix.to] } }, session)
      } else if (fix.kind === 'unlink' && (fix.edge === 'faction' || fix.edge === 'home' || fix.edge === 'base')) {
        await canvas!.patchCard({ canvasId: workId, cardId: card.id, fields: { ...card.fields, [fix.edge]: without(card.fields?.[fix.edge], request.node) } }, session)
      } else if (fix.kind === 'drop' && graph.nodes.get(fix.id)?.kind === 'relation') {
        await canvas!.deleteCard!({ canvasId: workId, cardId: card.id }, session)
      }
    }
    // Events: clear the deleted node from places / who / causes; drop the event itself when it is the node.
    const reveal = impact.node.kind === 'foreshadow' ? `fs:${request.node}` : undefined
    const timeline = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.timeline), session, raw => normalizeTimeline(raw), () => emptyTimeline(), doc => ({
      ...doc,
      events: doc.events.filter(event => event.id !== request.node).map(event => normalizeEvent({
        ...event,
        ...(event.places === undefined ? {} : { places: event.places.filter(id => id !== request.node) }),
        ...(event.who === undefined ? {} : { who: event.who.filter(id => id !== request.node) }),
        ...(event.causes === undefined ? {} : { causes: event.causes.filter(id => id !== request.node && id !== reveal) }),
      })!),
    }))
    if (!timeline.ok) return { ok: false, error: timeline.error }
    // Ideas: unbind from a deleted event (or a deleted foreshadow's reveal); delete the idea itself when it is the node.
    const ideas = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.ideas), session, raw => normalizeIdeas(raw), () => emptyIdeas(), doc => ({
      ...doc,
      ideas: doc.ideas.filter(idea => idea.id !== request.node).map(idea => {
        if (idea.eventId !== request.node && idea.eventId !== reveal) return idea
        const { eventId: _gone, ...rest } = idea
        return rest
      }),
    }))
    if (!ideas.ok) return { ok: false, error: ideas.error }
    if (isCard) {
      const gone = await canvas!.deleteCard!({ canvasId: workId, cardId: request.node }, session)
      if (!gone.ok) return { ok: false, error: gone.error === 'missing' ? 'missing' : 'io' }
    }
    return { ok: true, impact }
  }

  /* ------------------------------------------------------ chapter deletion */

  private async deletionTarget(workId: string, deletionId: string): Promise<FsTarget> {
    return this.fs.resolve(`${deletionId}.json`, { cwd: join(this.workDir(workId), WORK_FILES.deletions) })
  }

  private async readDeletionOperation(workId: string, deletionId: string): Promise<DocumentRead<ChapterDeletionOperation>> {
    return this.readJson(await this.deletionTarget(workId, deletionId), normalizeDeletionOperation)
  }

  private async writeDeletionOperation(operation: ChapterDeletionOperation, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly operation?: ChapterDeletionOperation }> {
    const sized = { ...operation, size: deletionOperationSize({ ...operation, size: 0 }) }
    const outcome = await this.mutateJson(await this.deletionTarget(operation.workId, operation.id), session, normalizeDeletionOperation, () => sized, () => sized)
    return outcome.ok ? { ok: true, operation: sized } : { ok: false, error: outcome.error }
  }

  /** List operations that still hold restorable chapter snapshots, newest first. */
  async listChapterDeletions(workId: string): Promise<ChapterDeletionOperation[]> {
    this.assertAlive('listChapterDeletions')
    const id = normalizeWorkId(workId)
    if (id === undefined) return []
    const directory = join(this.workDir(id), WORK_FILES.deletions)
    let entries: { name: string; type: 'file' | 'directory' | 'other' }[]
    try {
      entries = await this.fs.listDir(await this.fs.resolve(directory))
    } catch {
      return []
    }
    const operations: ChapterDeletionOperation[] = []
    for (const entry of entries) {
      if (entry.type !== 'file' || !entry.name.endsWith('.json')) continue
      const read = await this.readDeletionOperation(id, entry.name.slice(0, -5))
      if (typeof read === 'object' && read.data.status === 'preview' && Date.now() - Date.parse(read.data.updatedAt) > PREVIEW_TTL_MS) {
        const policy = this.policyOf(undefined)
        if (policy !== 'denied') await this.fs.deleteFile(await this.deletionTarget(id, read.data.id), undefined, undefined, policy).catch(() => undefined)
        continue
      }
      if (typeof read === 'object' && read.data.status !== 'preview' && read.data.status !== 'closed' && read.data.chapters.length > 0) operations.push(read.data)
    }
    return operations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /** Read one retained manuscript snapshot without exposing its derived records. */
  async readChapterDeletionSnapshot(request: { readonly workId: string; readonly deletionId: string; readonly chapter: number }): Promise<ChapterDeletionSnapshot | undefined> {
    this.assertAlive('readChapterDeletionSnapshot')
    const workId = normalizeWorkId(request.workId)
    const deletionId = cleanText(request.deletionId, 120)
    const chapter = cleanNumber(request.chapter)
    if (workId === undefined || deletionId === undefined || chapter === undefined) return undefined
    const read = await this.readDeletionOperation(workId, deletionId)
    if (typeof read !== 'object' || read.data.status === 'preview' || read.data.status === 'closed') return undefined
    return read.data.chapters.find(row => row.record.n === chapter)
  }

  private async snapshotChapter(meta: WorkMeta, record: ChapterRecord): Promise<ChapterDeletionSnapshot> {
    const workId = meta.id
    const n = record.n
    const targets = new Set([n])
    const path = this.bodyPath(meta, record)
    const target = path === undefined ? undefined : await this.fs.resolve(path)
    const info = target === undefined ? undefined : await this.fs.stat(target).catch(() => undefined)
    const body = await this.readChapterBody(meta, record)
    const [mentions, experiences, relations, history, minds, pending, feedback, timeline, ideas] = await Promise.all([
      this.listMentions({ workId }), this.listExperiences({ workId }), this.listRelationJournal({ workId }), this.listHistory({ workId }),
      this.listMinds({ workId }), this.readPendingItems(workId), this.readFeedback(workId), this.readTimeline(workId), this.readIdeas(workId),
    ])
    const owned = <T extends object>(file: string, rows: readonly T[]): T[] => rows.filter(row => journalRecordIsChapterOwned(file, row, targets))
    return {
      record, body, ...(info === undefined ? {} : { bodyVersion: info.version }),
      derived: {
        [WORK_FILES.mentions]: owned(WORK_FILES.mentions, mentions),
        [WORK_FILES.experiences]: owned(WORK_FILES.experiences, experiences),
        [WORK_FILES.relations]: owned(WORK_FILES.relations, relations),
        [WORK_FILES.history]: owned(WORK_FILES.history, history),
        [WORK_FILES.minds]: owned(WORK_FILES.minds, minds),
        [WORK_FILES.pending]: pending.filter(item => item.chapter === n),
        [WORK_FILES.chapterFeedback]: [...feedback.ideas, ...feedback.batches].filter(row => row.chapter === n),
        [WORK_FILES.timeline]: timeline.events.filter(event => event.chapters?.includes(n) === true || event.touched?.includes(n) === true || event.pre?.some(row => row.met === n) === true),
        [WORK_FILES.ideas]: ideas.ideas.filter(idea => idea.writtenIn === n),
      },
    }
  }

  /** Persist a chapter deletion preview with exact generation, body and derived snapshots. */
  async previewChapterDeletion(
    request: { readonly workId: string; readonly chapters: readonly number[] },
    session: Session | undefined,
    byAgent: boolean = false,
  ): Promise<{ readonly ok: true; readonly operation: ChapterDeletionOperation } | { readonly ok: false; readonly error: NovelError }> {
    this.assertAlive('previewChapterDeletion')
    const workId = normalizeWorkId(request.workId)
    const numbers = [...new Set(request.chapters)].sort((a, b) => a - b)
    if (workId === undefined || numbers.length === 0 || numbers.length > 20 || numbers.some(n => !Number.isInteger(n) || n < 1)) return { ok: false, error: 'invalid-name' }
    return this.withWorkLock(workId, async () => {
      const meta = await this.readWorkMeta(workId)
      if (meta === undefined) return { ok: false as const, error: 'missing' as const }
      const active = await this.readChapters(workId)
      const rows = numbers.map(n => active.find(row => row.n === n))
      if (rows.some(row => row === undefined)) return { ok: false as const, error: 'missing' as const }
      const snapshots = await Promise.all(rows.map(row => this.snapshotChapter(meta, row!)))
      const targets = new Set(numbers)
      const built = await this.bookGraph(workId)
      const board = built?.entries.board
      const newIds = new Set(snapshots.flatMap(row => row.record.newCards ?? []))
      const cascadeCards = [...newIds].flatMap(cardId => {
        const card = board?.cards.find(row => row.id === cardId)
        if (card === undefined || card.status !== 'kept' || built === undefined) return []
        const impact = deleteImpact(built.graph, cardId, built.written)
        if (impact === undefined || impact.auto.length > 0 || impact.chapters.some(n => !targets.has(n))) return []
        return [{ id: cardId, status: 'kept' as const }]
      })
      const cascadeIds = new Set(cascadeCards.map(row => row.id))
      const review = new Set<string>()
      for (const row of snapshots) {
        for (const id of [...row.record.settings ?? [], ...row.record.newCards ?? [], ...row.record.plan?.uses ?? [], ...row.record.plan?.cast.map(member => member.who) ?? [], ...(row.record.plan?.pov === undefined ? [] : [row.record.plan.pov])]) {
          if (!cascadeIds.has(id) && board?.cards.some(card => card.id === id && card.status === 'kept')) review.add(id)
        }
        for (const values of Object.values(row.derived)) {
          if (!Array.isArray(values)) continue
          for (const value of values) {
            if (typeof value !== 'object' || value === null) continue
            const item = value as Record<string, unknown>
            for (const key of ['characterId', 'relationId', 'foreshadowId', 'cardId']) {
              const id = item[key]
              if (typeof id === 'string' && !cascadeIds.has(id) && board?.cards.some(card => card.id === id && card.status === 'kept')) review.add(id)
            }
          }
        }
      }
      const now = new Date().toISOString()
      const operation: ChapterDeletionOperation = {
        version: 1, id: `del_${crypto.randomUUID()}`, workId, status: 'preview', chapters: snapshots,
        cascadeCards, reviewCards: [...review], createdAt: now, updatedAt: now,
        ...(session === undefined ? {} : { sessionId: String(session.id) }),
        ...(byAgent ? { askUserSeq: latestUserSeq(session) ?? 0 } : {}), size: 0, finished: {},
      }
      const written = await this.writeDeletionOperation(operation, session)
      return written.ok ? { ok: true as const, operation: written.operation! } : { ok: false as const, error: written.error ?? 'io' as const }
    })
  }

  /** Apply a persisted preview. Deletion commits at the tombstone; later cleanup is retryable and reported separately. */
  async applyChapterDeletion(
    request: { readonly workId: string; readonly deletionId: string; readonly cards?: readonly string[] },
    session: Session | undefined,
    byAgent: boolean = false,
  ): Promise<{ readonly ok: true; readonly operation: ChapterDeletionOperation; readonly deleted: number; readonly cleanupPending: boolean } | { readonly ok: false; readonly error: NovelError }> {
    this.assertAlive('applyChapterDeletion')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    return this.withWorkLock(workId, async () => {
      const read = await this.readDeletionOperation(workId, request.deletionId)
      if (typeof read !== 'object') return { ok: false as const, error: 'missing' as const }
      let operation = read.data
      if (operation.status === 'closed') return { ok: false as const, error: 'missing' as const }
      if (operation.status === 'active') return { ok: true as const, operation, deleted: 0, cleanupPending: false }
      const allowed = new Set(operation.cascadeCards.map(row => row.id))
      if ((request.cards ?? []).some(id => !allowed.has(id))) return { ok: false as const, error: 'invalid-name' as const }
      const cascadeCards = request.cards === undefined ? operation.cascadeCards : operation.cascadeCards.filter(row => request.cards!.includes(row.id))
      let deleted = 0
      if (operation.status === 'preview') {
        if (byAgent && (operation.sessionId !== String(session?.id) || latestUserSeq(session) === undefined || latestUserSeq(session)! <= (operation.askUserSeq ?? 0))) return { ok: false as const, error: 'plan-unseen' as const }
        const now = new Date().toISOString()
        const table = await this.readChapterSlots(workId)
        const already = operation.chapters.every(snapshot => table.some(row => row.n === snapshot.record.n && row.deletionId === operation.id))
        if (!already) {
          const meta = await this.readWorkMeta(workId)
          if (meta === undefined) return { ok: false as const, error: 'missing' as const }
          for (const snapshot of operation.chapters) {
            const current = table.find(row => row.n === snapshot.record.n && row.deletedAt === undefined)
            if (current === undefined || chapterIdentity(current) !== chapterIdentity(snapshot.record) || current.updatedAt !== snapshot.record.updatedAt) return { ok: false as const, error: 'stale' as const }
            const body = await this.readChapterBody(meta, current)
            if (bodyFingerprint(body) !== bodyFingerprint(snapshot.body)) return { ok: false as const, error: 'stale' as const }
          }
          const targets = new Set(operation.chapters.map(row => row.record.n))
          const tombstoned = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.chapters), session, raw => normalizeChapterTable(raw), undefined, (table, timestamp) => {
            for (const snapshot of operation.chapters) {
              const index = table.chapters.findIndex(row => row.n === snapshot.record.n && row.deletedAt === undefined)
              if (index < 0 || chapterIdentity(table.chapters[index]!) !== chapterIdentity(snapshot.record)) return 'stale'
              table.chapters[index] = chapterTombstone(table.chapters[index]!, operation.id, timestamp)
            }
            if (!table.chapters.some(row => targets.has(row.n) && row.deletionId === operation.id)) return 'stale'
            return table
          })
          if (!tombstoned.ok) return { ok: false as const, error: tombstoned.error }
        }
        operation = { ...operation, status: 'active', cascadeCards, updatedAt: now }
        const activated = await this.writeDeletionOperation(operation, session)
        if (!activated.ok) return { ok: false as const, error: activated.error ?? 'io' as const }
        operation = activated.operation!
        deleted = operation.chapters.length
      }
      const cleanupError = await this.cleanupChapterDeletion(operation, session)
      operation = { ...operation, status: cleanupError === undefined ? 'active' : 'cleanup-pending', ...(cleanupError === undefined ? {} : { cleanupError }), updatedAt: new Date().toISOString() }
      const finished = await this.writeDeletionOperation(operation, session)
      if (!finished.ok) return { ok: false as const, error: finished.error ?? 'io' as const }
      return { ok: true as const, operation: finished.operation!, deleted, cleanupPending: cleanupError !== undefined }
    })
  }

  /** Remove source files and derived rows idempotently; manual corrections stay in place. */
  private async cleanupChapterDeletion(operation: ChapterDeletionOperation, session: Session | undefined): Promise<string | undefined> {
    const { workId } = operation
    const targets = new Set(operation.chapters.map(row => row.record.n))
    const meta = await this.readWorkMeta(workId)
    if (meta === undefined) return 'missing'
    const errors: string[] = []
    const resolved = this.resolveFence(session)
    if (resolved === 'denied' || resolved?.mode === 'read-only') return 'denied'
    for (const snapshot of operation.chapters) {
      const path = this.bodyPath(meta, snapshot.record)
      if (path === undefined || snapshot.bodyVersion === undefined) continue
      try {
        const target = await this.fs.resolve(path)
        const info = await this.fs.stat(target).catch(() => undefined)
        if (info === undefined) continue
        const policy = resolved === undefined || meta.workspace === undefined ? undefined : { ...resolved, workspaceRoot: meta.workspace }
        await this.fs.deleteFile(target, { version: FsVersion(snapshot.bodyVersion) }, undefined, policy)
      } catch (error) {
        errors.push(`${snapshot.record.file}:${novelErrorOf(error)}`)
      }
    }
    const documents: { readonly file: 'timeline' | 'ideas' | 'pending' | 'chapterFeedback'; readonly mutate: () => Promise<{ readonly ok: boolean; readonly error?: NovelError }> }[] = [
      { file: 'timeline', mutate: async () => this.mutateJson(await this.fileTarget(workId, WORK_FILES.timeline), session, raw => normalizeTimeline(raw), undefined, doc => timelineWithoutChapters(doc, targets)) },
      { file: 'ideas', mutate: async () => this.mutateJson(await this.fileTarget(workId, WORK_FILES.ideas), session, raw => normalizeIdeas(raw), undefined, doc => ideasWithoutChapters(doc, targets)) },
      { file: 'pending', mutate: async () => this.mutateJson(await this.fileTarget(workId, WORK_FILES.pending), session, raw => normalizePendingTable(raw), undefined, doc => pendingWithoutChapters(doc, targets)) },
      { file: 'chapterFeedback', mutate: async () => this.mutateJson(await this.fileTarget(workId, WORK_FILES.chapterFeedback), session, normalizeChapterFeedback, undefined, doc => feedbackWithoutChapters(doc, targets)) },
    ]
    for (const document of documents) {
      const outcome = await document.mutate()
      if (!outcome.ok && outcome.error !== 'missing') errors.push(`${document.file}:${outcome.error ?? 'io'}`)
    }
    for (const file of [WORK_FILES.mentions, WORK_FILES.experiences, WORK_FILES.relations, WORK_FILES.history, WORK_FILES.minds] as const) {
      const outcome = await this.appendJsonl(await this.fileTarget(workId, file), session, [], record => journalRecordIsChapterOwned(file, record, targets))
      if (!outcome.ok) errors.push(`${file}:${outcome.error ?? 'io'}`)
    }
    const canvas = this.canvas
    if (canvas === undefined && operation.cascadeCards.length > 0) errors.push('cards:missing')
    for (const card of operation.cascadeCards) {
      const current = canvas && 'readBoard' in canvas ? (await canvas.readBoard({ canvasId: workId })) : undefined
      const record = current?.ok === true ? current.board.cards.find(row => row.id === card.id) : undefined
      if (record === undefined || record.status === 'archived') continue
      const outcome = await canvas!.patchCard({ canvasId: workId, cardId: card.id, status: 'archived' }, session)
      if (!outcome.ok) errors.push(`${card.id}:${outcome.error}`)
    }
    const aligned = await this.alignAck({ workId, ids: operation.chapters.map(row => chapterIdentity(row.record)) }, session)
    if (!aligned.ok) errors.push(`align:${aligned.error ?? 'io'}`)
    const invalidated = await this.alignInvalidate(workId, operation.reviewCards, session)
    if (!invalidated.ok) errors.push(`align:${invalidated.error ?? 'io'}`)
    return errors.length === 0 ? undefined : errors.join(',')
  }

  /** Force shared-card review without pretending their current fields can be rolled back safely. */
  private async alignInvalidate(workId: string, ids: readonly string[], session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    if (ids.length === 0) return { ok: true }
    const baseline = await this.alignRead({ workId }, session)
    if (!baseline.ok) return { ok: false, error: baseline.error ?? 'io' }
    const built = await this.bookGraph(workId)
    if (built === undefined) return { ok: false, error: 'missing' }
    const outcome = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.align), session, raw => normalizeAlign(raw), undefined, (doc, now) => {
      const nodes = { ...doc.nodes }
      for (const id of ids) {
        if (!built.graph.nodes.has(id) || nodes[id] === undefined) continue
        nodes[id] = { ...nodes[id]!, fp: `chapter-deleted:${now}` }
      }
      return { ...doc, nodes, at: now }
    })
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error }
  }

  /** Restore selected chapters as new generations, with their bodies and plans but without replaying old memories. */
  async restoreChapters(
    request: { readonly workId: string; readonly deletionId: string; readonly chapters?: readonly number[]; readonly cards?: readonly string[]; readonly position?: 'original' | 'next' },
    session: Session | undefined,
  ): Promise<{ readonly ok: true; readonly operation: ChapterDeletionOperation; readonly restored: number; readonly cardErrors: readonly string[] } | { readonly ok: false; readonly error: NovelError }> {
    this.assertAlive('restoreChapters')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    return this.withWorkLock(workId, async () => {
      const read = await this.readDeletionOperation(workId, request.deletionId)
      if (typeof read !== 'object') return { ok: false as const, error: 'missing' as const }
      const operation = read.data
      if (operation.status === 'cleanup-pending') return { ok: false as const, error: 'cleanup-pending' as const }
      if (operation.status !== 'active') return { ok: false as const, error: 'missing' as const }
      const targets = new Set(request.chapters ?? operation.chapters.map(row => row.record.n))
      const snapshots = operation.chapters.filter(row => targets.has(row.record.n))
      if (targets.size === 0 || snapshots.length !== targets.size) return { ok: false as const, error: 'invalid-name' as const }
      const allowed = new Set(operation.cascadeCards.map(row => row.id))
      const restoreCards = request.cards ?? []
      if (restoreCards.some(id => !allowed.has(id))) return { ok: false as const, error: 'invalid-name' as const }
      const meta = await this.readWorkMeta(workId)
      if (meta === undefined) return { ok: false as const, error: 'missing' as const }
      const active = await this.readChapters(workId)
      let nextN = active.reduce((max, row) => Math.max(max, row.n), 0) + 1
      const assignments: { readonly snapshot: ChapterDeletionSnapshot; readonly record: ChapterRecord }[] = []
      const now = new Date().toISOString()
      for (const snapshot of [...snapshots].sort((a, b) => a.record.seq - b.record.seq || a.record.n - b.record.n)) {
        const occupied = active.some(row => row.n === snapshot.record.n)
        if (occupied && request.position !== 'next') return { ok: false as const, error: 'duplicate' as const }
        const n = occupied ? nextN : snapshot.record.n
        nextN = Math.max(nextN, n + 1)
        assignments.push({ snapshot, record: restoredChapterRecord(snapshot, n, session === undefined ? undefined : String(session.id), now) })
      }
      const resolved = this.resolveFence(session)
      if (resolved === 'denied' || resolved?.mode === 'read-only') return { ok: false as const, error: 'denied' as const }
      const created: { readonly target: FsTarget; readonly policy: SandboxExecutionPolicy | undefined }[] = []
      const rollback = async (): Promise<void> => {
        for (const item of created.reverse()) await this.fs.deleteFile(item.target, undefined, undefined, item.policy).catch(() => undefined)
      }
      for (const { snapshot, record } of assignments) {
        if (snapshot.body.trim() === '') continue
        if (meta.workspace === undefined) { await rollback(); return { ok: false as const, error: 'no-workspace' as const } }
        const target = await this.fs.resolve(join(meta.workspace, meta.title, record.file))
        const policy = resolved === undefined ? undefined : { ...resolved, workspaceRoot: meta.workspace }
        try {
          await this.fs.writeText(target, snapshot.body, { kind: 'createIfAbsent' }, undefined, policy)
          created.push({ target, policy })
        } catch (error) {
          await rollback()
          return { ok: false as const, error: novelErrorOf(error) }
        }
      }
      const registered = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.chapters), session, raw => normalizeChapterTable(raw), undefined, table => {
        for (const { record } of assignments) {
          if (table.chapters.some(row => row.n === record.n && row.deletedAt === undefined)) return 'duplicate'
          table.chapters.push(record)
        }
        return table
      })
      if (!registered.ok) { await rollback(); return { ok: false as const, error: registered.error } }
      const cardErrors: string[] = []
      const canvas = this.canvas
      for (const cardId of restoreCards) {
        if (canvas === undefined) { cardErrors.push(cardId); continue }
        const outcome = await canvas.patchCard({ canvasId: workId, cardId, status: 'kept' }, session)
        if (!outcome.ok) cardErrors.push(cardId)
      }
      let next = finishDeletionChapters(operation, targets, 'restored', new Date().toISOString())
      next = { ...next, cascadeCards: next.cascadeCards.filter(row => !restoreCards.includes(row.id)) }
      const written = await this.writeDeletionOperation(next, session)
      if (!written.ok) return { ok: false as const, error: written.error ?? 'io' as const }
      return { ok: true as const, operation: written.operation!, restored: assignments.length, cardErrors }
    })
  }

  /** Permanently remove selected snapshots; current tombstones and later generations are never reactivated. */
  async purgeChapters(
    request: { readonly workId: string; readonly deletionId: string; readonly chapters?: readonly number[] },
    session: Session | undefined,
  ): Promise<{ readonly ok: true; readonly operation: ChapterDeletionOperation; readonly purged: number; readonly cardErrors: readonly string[] } | { readonly ok: false; readonly error: NovelError }> {
    this.assertAlive('purgeChapters')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    return this.withWorkLock(workId, async () => {
      const read = await this.readDeletionOperation(workId, request.deletionId)
      if (typeof read !== 'object') return { ok: false as const, error: 'missing' as const }
      let operation = read.data
      if (operation.status !== 'active' && operation.status !== 'cleanup-pending') return { ok: false as const, error: 'missing' as const }
      if (operation.status === 'cleanup-pending') {
        const cleanupError = await this.cleanupChapterDeletion(operation, session)
        if (cleanupError !== undefined) return { ok: false as const, error: 'cleanup-pending' as const }
        const { cleanupError: _cleanupError, ...rest } = operation
        operation = { ...rest, status: 'active', updatedAt: new Date().toISOString() }
      }
      const targets = new Set(request.chapters ?? operation.chapters.map(row => row.record.n))
      if (targets.size === 0 || ![...targets].every(n => operation.chapters.some(row => row.record.n === n))) return { ok: false as const, error: 'invalid-name' as const }
      let next = finishDeletionChapters(operation, targets, 'purged', new Date().toISOString())
      const cardErrors: string[] = []
      if (next.chapters.length === 0) {
        const canvas = this.canvas
        for (const card of next.cascadeCards) {
          if (canvas?.deleteCard === undefined) { cardErrors.push(card.id); continue }
          const board = await canvas.readBoard({ canvasId: workId })
          const current = board.ok ? board.board.cards.find(row => row.id === card.id) : undefined
          if (current?.status !== 'archived') continue
          const outcome = await canvas.deleteCard({ canvasId: workId, cardId: card.id }, session)
          if (!outcome.ok) cardErrors.push(card.id)
        }
        next = { ...next, cascadeCards: [] }
      }
      const written = await this.writeDeletionOperation(next, session)
      if (!written.ok) return { ok: false as const, error: written.error ?? 'io' as const }
      return { ok: true as const, operation: written.operation!, purged: targets.size, cardErrors }
    })
  }

  /** Whether a display number must stay unavailable until its old files and derived rows finish cleanup. */
  private async pendingChapterReuse(workId: string, n: number): Promise<boolean> {
    return (await this.listChapterDeletions(workId)).some(operation => operation.status === 'cleanup-pending' && operation.chapters.some(row => row.record.n === n))
  }

  /* ------------------------------------------------------------ 待对齐 */

  /** Every node's fingerprint now (a written chapter with its text). */
  private async nodesNow(workId: string, built: { readonly graph: BookGraph; readonly written: ReadonlySet<number>; readonly entries: WorkEntries }, only?: ReadonlySet<string>): Promise<{ readonly now: Map<string, NodeNow>; readonly bodies: Map<number, string> }> {
    const now = new Map<string, NodeNow>()
    const bodies = new Map<number, string>()
    const cards = new Map(built.entries.board.cards.map(card => [card.id, card]))
    const { events } = await this.allEvents(workId)
    const ideas = await this.readIdeas(workId)
    const meta = await this.readWorkMeta(workId)
    const chapters = await this.readChapters(workId)
    for (const [id, node] of built.graph.nodes) {
      if (only !== undefined && !only.has(id)) continue
      if (node.kind === 'chapter') {
        const n = node.chapter!
        const chapter = chapters.find(row => row.n === n)
        if (chapter === undefined || meta === undefined || !built.written.has(n)) { now.set(id, { fp: fingerprint(chapter?.plan ?? null) }); continue }
        const body = await this.readChapterBody(meta, chapter)
        bodies.set(n, body)
        now.set(id, { fp: bodyFingerprint(body) ?? '', body })
      } else if (node.kind === 'event') {
        const event = events.find(row => row.id === id)
        if (event === undefined || event.foreshadowId !== undefined) continue
        const { order: _o, createdAt: _c, touched: _t, since: _s, pre: _p, ...stable } = event
        now.set(id, { fp: fingerprint(stable) })
      } else if (node.kind === 'idea') {
        const idea = ideas.ideas.find(row => row.id === id)
        if (idea !== undefined) now.set(id, { fp: fingerprint({ text: idea.text, eventId: idea.eventId ?? null }) })
      } else {
        const card = cards.get(id)
        // What a card says, not where it is filed: 整理设定 moving a card to another shelf is not a change to check.
        if (card !== undefined) now.set(id, { fp: fingerprint({ status: card.status, fields: card.fields ?? {} }) })
      }
    }
    return { now, bodies }
  }

  /**
   * What changed since the book was last aligned (align.ts). The first read
   * of a book takes the book as it is as the baseline: nothing is pending.
   */
  async alignRead(request: { readonly workId: string }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly items?: readonly AlignItem[]; readonly auto?: readonly AlignAuto[]; readonly at?: string }> {
    this.assertAlive('alignRead')
    const built = await this.bookGraph(request.workId)
    if (built === undefined) return { ok: false, error: 'missing' }
    const workId = built.entries.board.id
    const target = await this.fileTarget(workId, WORK_FILES.align)
    const read = await this.readJson(target, raw => normalizeAlign(raw))
    const { now, bodies } = await this.nodesNow(workId, built)
    if (typeof read !== 'object' || read.data.version !== ALIGN_VERSION) {
      const at = new Date().toISOString()
      const doc = baselineOf(built.graph, now, built.written, at)
      const wrote = await this.mutateJson(target, session, raw => normalizeAlign(raw), () => doc, () => doc)
      return wrote.ok ? { ok: true, items: [], auto: [], at } : { ok: false, error: wrote.error }
    }
    const { items, auto } = alignChanges(read.data, built.graph, now, built.written, bodies)
    return { ok: true, items, auto, at: read.data.at }
  }

  /** Bring nodes up to now in the baseline ('all': the whole book); an item done is an item gone. */
  async alignAck(request: { readonly workId: string; readonly ids: readonly string[] | 'all' }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    this.assertAlive('alignAck')
    const built = await this.bookGraph(request.workId)
    if (built === undefined) return { ok: false, error: 'missing' }
    const workId = built.entries.board.id
    const target = await this.fileTarget(workId, WORK_FILES.align)
    const current = await this.readJson(target, raw => normalizeAlign(raw))
    const whole = request.ids === 'all' || typeof current !== 'object' || current.data.version !== ALIGN_VERSION
    const { now } = await this.nodesNow(workId, built, whole ? undefined : new Set(request.ids))
    const at = new Date().toISOString()
    const outcome = await this.mutateJson(target, session, raw => normalizeAlign(raw),
      () => baselineOf(built.graph, now, built.written, at),
      (doc: AlignDoc) => whole ? baselineOf(built.graph, now, built.written, at) : ackNodes(doc, request.ids as readonly string[], built.graph, now, built.written, at))
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error }
  }

  /** The nodes whose fingerprint moved since the baseline (for acking what a tool just did). */
  async alignMoved(workId: string): Promise<string[]> {
    const read = await this.alignRead({ workId }, undefined)
    return [...(read.items ?? []).map(item => item.node), ...(read.auto ?? []).map(item => item.node)]
  }

  /* ----------------------------------------------------- character minds */

  /** The memory journal: what characters came to believe and intend, oldest first. */
  async listMinds(request: { readonly workId: string; readonly characterId?: string }): Promise<MindEntry[]> {
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return []
    const deleted = await this.deletedChapterNumbers(id)
    const lines = await this.readJsonl(await this.fileTarget(id, WORK_FILES.minds), raw => normalizeMindEntry(raw))
    return lines.filter(line => !journalRecordIsChapterOwned(WORK_FILES.minds, line, deleted) && (request.characterId === undefined || line.characterId === request.characterId))
  }

  /** Append the person's correction to a character's memory; re-reconciliation never replaces it. */
  async correctMind(request: NovelMindCorrectRequest & { readonly workId: string }, session: Session | undefined): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    this.assertAlive('correctMind')
    const workId = normalizeWorkId(request.workId)
    const entries = workId === undefined ? undefined : await this.readEntries(workId)
    const text = cleanText(request.text, 300)
    if (workId === undefined || entries === undefined) return { ok: false, error: 'missing' }
    if (entries.roleOf.get(request.cardId) !== 'character' || text === undefined) return { ok: false, error: 'invalid-name' }
    const source = BELIEF_SOURCES.find(candidate => candidate === request.source)
    const from = cleanText(request.from, 80)
    const chapter = Math.max(1, entries.currentChapter)
    const appended = await this.appendJsonl(await this.fileTarget(workId, WORK_FILES.minds), session, [{
      characterId: request.cardId, chapter, kind: request.kind, text, origin: 'manual',
      ...(request.kind === 'belief' && source !== undefined ? { source } : {}),
      ...(request.kind === 'belief' && from !== undefined ? { from } : {}),
      createdAt: new Date().toISOString(),
    }])
    return appended.ok ? { ok: true } : { ok: false, error: appended.error ?? 'io' }
  }

  /**
   * 整理设定, step one: the plan the agent proposes, stored and answered as
   * the 整理结果. Every old 世界 card (category role `world`) is moved by
   * default to the shelf its 类型 names (地点 → 地点, 势力 → 势力, 道具 → 物种与道具,
   * the rest → 体系); the agent's `moves` override that and may move any
   * setting or 原则 card, with a parent (a card handle, or a `create`'s name
   * or key); `create` adds the shelf entries the text only implied. Nothing
   * moves until {@link organizeApply}.
   * @param request - work id, the agent's moves and new entries.
   * @param session - the session the plan is put to the person in (the apply guard).
   * @returns the stored plan and its rendering, or the failure code (`unknown` names handles that resolve to no card).
   */
  async organizePreview(
    request: { readonly workId: string; readonly moves?: unknown; readonly create?: unknown },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly text?: string; readonly unknown?: readonly string[] }> {
    this.assertAlive('organizePreview')
    const workId = normalizeWorkId(request.workId)
    const entries = workId === undefined ? undefined : await this.readEntries(workId)
    if (workId === undefined || entries === undefined) return { ok: false, error: 'missing' }
    const categoryRole = new Map(entries.board.categories.map(category => [category.id, category.role]))
    const cardOf = (cardId: string): NovelCardView | undefined => entries.board.cards.find(card => card.id === cardId)
    const unknown: string[] = []
    const text = (value: unknown, max: number): string | undefined => cleanText(typeof value === 'number' ? String(value) : value, max)
    const creates: OrganizeCreate[] = (Array.isArray(request.create) ? request.create : []).flatMap((row, index): OrganizeCreate[] => {
      if (typeof row !== 'object' || row === null) return []
      const item = row as Record<string, unknown>
      const to = organizeTargetOf(item['to'] ?? item['kind'])
      const name = text(item['name'], 80)
      const rule = text(item['rule'] ?? item['text'], 2000)
      if (to === undefined || to === 'principle' || name === undefined || rule === undefined) {
        unknown.push(`create[${index}]`)
        return []
      }
      return [{ key: `n${index + 1}`, to, name, rule, ...(text(item['parent'], 80) === undefined ? {} : { parent: text(item['parent'], 80)! }) }]
    })
    // A parent is a card on the board, or one of the new entries (by key or name).
    const parentOf = (token: string | undefined): string | undefined => {
      if (token === undefined) return undefined
      const created = creates.find(row => row.key === token || row.name === token)
      if (created !== undefined) return created.key
      const handle = this.resolveCard(entries, token, 'world')
      if (handle?.role === 'world') return handle.cardId
      unknown.push(token)
      return undefined
    }
    const moves = new Map<string, OrganizeMove>()
    for (const card of entries.board.cards) {
      if (card.status === 'archived' || categoryRole.get(card.kind) !== 'world') continue
      const kind = typeof card.fields?.['kind'] === 'string' ? card.fields['kind'] : undefined
      moves.set(card.id, { cardId: card.id, to: sortOfWorldKind(kind) })
    }
    for (const row of Array.isArray(request.moves) ? request.moves : []) {
      if (typeof row !== 'object' || row === null) continue
      const item = row as Record<string, unknown>
      const handle = this.resolveCard(entries, item['card'] ?? item['cardId'] ?? item['id'])
      const to = organizeTargetOf(item['to'])
      if (handle === undefined || (handle.role !== 'world' && handle.role !== 'principle') || to === undefined) {
        unknown.push(String(item['card'] ?? item['cardId'] ?? item['id'] ?? '?'))
        continue
      }
      const parent = parentOf(text(item['parent'], 80))
      const name = text(item['name'], 80)
      moves.set(handle.cardId, { cardId: handle.cardId, to, ...(name === undefined ? {} : { name }), ...(parent === undefined ? {} : { parent }) })
    }
    const resolvedCreates = creates.map(row => {
      const parent = row.parent === undefined ? undefined : parentOf(row.parent)
      const { parent: _raw, ...rest } = row
      return { ...rest, ...(parent === undefined ? {} : { parent }) }
    })
    if (unknown.length > 0) return { ok: false, error: 'invalid-name', unknown }
    // A 原则 card that stays a 原则 is no move at all.
    const list = [...moves.values()].filter(move => !(move.to === 'principle' && categoryRole.get(cardOf(move.cardId)?.kind ?? '') === 'principle'))
    const askSeq = latestUserSeq(session)
    const plan: OrganizePlan = {
      moves: list, creates: resolvedCreates, at: new Date().toISOString(),
      ...(session === undefined || askSeq === undefined ? {} : { ask: { session: String(session.id), userSeq: askSeq } }),
    }
    const outcome = await this.mutateJson(await this.fileTarget(workId, WORK_FILES.organize), session, raw => normalizeOrganizePlan(raw), () => plan, () => plan)
    if (!outcome.ok) return { ok: false, error: outcome.error }
    const nameOf = (cardId: string): string => {
      const view = entries.rules.find(candidate => candidate.cardId === cardId)
      return view === undefined ? cardId : `[${view.ref}] ${view.name ?? view.text.slice(0, 16)}`
    }
    const fromOf = (cardId: string): string => {
      const card = cardOf(cardId)
      const role = categoryRole.get(card?.kind ?? '')
      if (role === 'principle') return '原则'
      if (role === 'world') return `世界${typeof card?.fields?.['kind'] === 'string' ? ` · ${card.fields['kind']}` : ''}`
      const sort = SETTING_SORT_KEYS.find(key => key === role)
      return sort === undefined ? '—' : SETTING_SORTS[sort]
    }
    return { ok: true, text: renderOrganizePlan(plan, nameOf, fromOf) }
  }

  /**
   * 整理设定, step two: apply the stored plan — only when the person has said
   * something since it was put to them (an agent cannot propose and apply in
   * one breath; a session that carries no history skips the guard). New
   * entries land first, then every move refiles its card on the target
   * shelf with its fields carried over (a 原则 becomes 名称 + 设定, a setting
   * becoming a 原则 keeps its text), then the parents are set. An old 世界
   * category left empty is switched off.
   * @param request - work id.
   * @param session - the session that owns the gesture; supplies the fence.
   * @returns how many cards moved and were created, or the failure code (`no-proposal`, `plan-unseen`).
   */
  async organizeApply(
    request: { readonly workId: string },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly moved?: number; readonly created?: number; readonly failed?: readonly string[] }> {
    this.assertAlive('organizeApply')
    const canvas = this.canvas
    const workId = normalizeWorkId(request.workId)
    if (canvas === undefined || workId === undefined) return { ok: false, error: 'missing' }
    const read = await this.readJson(await this.fileTarget(workId, WORK_FILES.organize), raw => normalizeOrganizePlan(raw))
    const plan = typeof read === 'object' ? read.data : undefined
    if (plan === undefined || plan.appliedAt !== undefined) return { ok: false, error: 'no-proposal' }
    const userSeq = latestUserSeq(session)
    if (plan.ask !== undefined && plan.ask.session === String(session?.id) && userSeq !== undefined && userSeq <= plan.ask.userSeq) {
      return { ok: false, error: 'plan-unseen' }
    }
    let first = await canvas.readBoard({ canvasId: workId })
    if (!first.ok) return { ok: false, error: canvasErrorOf(first.error) }
    // Any write catches the board up to the genre (the shelves seed then).
    const anchor = first.board.cards[0]
    if (anchor !== undefined && SETTING_SORT_KEYS.some(sort => !first.ok || !first.board.categories.some(category => category.role === sort))) {
      const touched = await canvas.patchCard({ canvasId: workId, cardId: anchor.id, status: anchor.status }, session)
      if (touched.ok) first = touched
    }
    if (!first.ok) return { ok: false, error: 'io' }
    let board = first.board
    const categoryFor = (to: string): string | undefined => board.categories.find(category => category.role === to)?.id
    const failed: string[] = []
    const createdIds = new Map<string, string>()
    for (const row of plan.creates) {
      const category = categoryFor(row.to)
      const mutation = category === undefined ? undefined : await canvas.proposeCard({ canvasId: workId, kind: category, text: '', fields: { name: row.name, rule: row.rule }, live: true, comment: '整理设定时新建' }, session)
      if (mutation === undefined || !mutation.ok) { failed.push(row.name); continue }
      board = mutation.board
      createdIds.set(row.key, board.cards[board.cards.length - 1]!.id)
    }
    const idOf = (parent: string | undefined): string | undefined => parent === undefined ? undefined : createdIds.get(parent) ?? (board.cards.some(card => card.id === parent) ? parent : undefined)
    let moved = 0
    for (const move of plan.moves) {
      const card = board.cards.find(candidate => candidate.id === move.cardId)
      const category = categoryFor(move.to)
      if (card === undefined || category === undefined) { failed.push(move.cardId); continue }
      const was = { ...card.fields }
      const fromPrinciple = typeof was['principle'] === 'string' && was['rule'] === undefined
      const body = String(was['rule'] ?? was['principle'] ?? card.text ?? '')
      const parent = idOf(move.parent)
      const fields: Record<string, NovelFieldValue> = move.to === 'principle'
        ? { principle: typeof was['name'] === 'string' && !body.startsWith(was['name']) ? `${was['name']}：${body}` : body }
        : {
            name: move.name ?? (typeof was['name'] === 'string' && !fromPrinciple ? was['name'] : settingNameOf(body)),
            rule: body,
            ...(parent === undefined ? {} : { parent: [parent] }),
            ...(Array.isArray(was['base']) ? { base: was['base'] } : {}),
          }
      const mutation = await canvas.patchCard({ canvasId: workId, cardId: card.id, kind: category, fields }, session)
      if (!mutation.ok) { failed.push(move.cardId); continue }
      board = mutation.board
      moved += 1
    }
    for (const row of plan.creates) {
      const id = createdIds.get(row.key)
      const parent = idOf(row.parent)
      const card = board.cards.find(candidate => candidate.id === id)
      if (card === undefined || parent === undefined) continue
      const mutation = await canvas.patchCard({ canvasId: workId, cardId: card.id, fields: { ...card.fields, parent: [parent] } }, session)
      if (mutation.ok) board = mutation.board
    }
    // The old 世界 category, once nothing live is left in it, steps aside.
    const legacy = board.categories.find(category => category.role === 'world')
    if (legacy !== undefined && canvas.setCategories !== undefined && !board.cards.some(card => card.kind === legacy.id && card.status !== 'archived')) {
      const rows = (board.categories as unknown as readonly Record<string, unknown>[]).map(row => row['id'] === legacy.id ? { ...row, enabled: false } : row)
      await canvas.setCategories({ canvasId: workId, categories: rows }, session as Session)
    }
    await this.mutateJson(await this.fileTarget(workId, WORK_FILES.organize), session, raw => normalizeOrganizePlan(raw), undefined, (doc, now) => ({ ...doc, appliedAt: now }))
    await this.ensureRefs(workId, session)
    return { ok: true, moved, created: createdIds.size, ...(failed.length === 0 ? {} : { failed }) }
  }

  /**
   * The user's decision on the pending outline proposal: adopting folds it
   * into the outline (one revision, one history row naming what moved);
   * discarding drops it.
   * @param request - work id and the action.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the fresh outline, or the failure code (`no-proposal`: nothing pending).
   */
  async decideOutline(
    request: { readonly workId: string; readonly action: 'accept' | 'discard' },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly outline?: OutlineDoc }> {
    this.assertAlive('decideOutline')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    let outline: OutlineDoc | undefined
    const outcome = await this.mutateJson(
      await this.fileTarget(workId, WORK_FILES.outline), session,
      raw => normalizeOutline(raw),
      undefined,
      (doc, now) => {
        const proposal = doc.proposal
        if (proposal === undefined) return 'no-proposal'
        const { proposal: _dropped, ...rest } = doc
        if (request.action === 'discard') {
          outline = rest
          return outline
        }
        const sketches = new Map(doc.sketches.map(row => [row.n, row.line]))
        for (const row of proposal.sketches ?? []) sketches.set(row.n, row.line)
        const length = proposal.sheet?.length === undefined ? doc.sheet.length : { ...doc.sheet.length, ...proposal.sheet.length }
        const revision = doc.revision + 1
        outline = {
          ...rest,
          sheet: { ...doc.sheet, ...proposal.sheet, ...(length === undefined ? {} : { length }) },
          volumes: proposal.volumes ?? doc.volumes,
          sketches: [...sketches].sort((a, b) => a[0] - b[0]).map(([n, line]) => ({ n, line })),
          revision,
          history: [...doc.history, { revision, at: now, summary: outlineChangeSummary(proposal) }].slice(-100),
        }
        return outline
      },
    )
    if (!outcome.ok || outline === undefined) return { ok: false, error: outcome.ok ? 'io' : outcome.error }
    return { ok: true, outline }
  }

  /**
   * A plan's handles stored as card ids where they resolve (a ref or a name
   * the board does not know is kept as written). A plan names an existing
   * foreshadow by its number: a question written where the id goes resolves
   * to no card, and the story log, the brief and the reconciliation would all
   * lose the op — so it is refused, naming the handles.
   */
  private async resolvePlan(workId: string, rawPlan: ChapterPlan): Promise<{ readonly plan: ChapterPlan } | { readonly unknown: readonly string[] }> {
    const entries = await this.readEntries(workId)
    if (entries === undefined) return { plan: rawPlan }
    const toCard = (token: string, role: EntryRole): string => {
      const handle = this.resolveCard(entries, token, role)
      return handle?.role === role ? handle.cardId : token
    }
    const unknown = rawPlan.foreshadowOps
      .filter(op => op.op !== '新埋' && (op.id === undefined || this.resolveCard(entries, op.id, 'foreshadow')?.role !== 'foreshadow'))
      .map(op => op.id ?? op.question ?? op.op)
    if (unknown.length > 0) return { unknown }
    return {
      plan: {
        ...rawPlan,
        foreshadowOps: rawPlan.foreshadowOps.map(op => op.id === undefined ? op : { ...op, id: toCard(op.id, 'foreshadow') }),
        cast: rawPlan.cast.map(member => ({ ...member, who: toCard(member.who, 'character') })),
        ...(rawPlan.infoGaps === undefined ? {} : { infoGaps: rawPlan.infoGaps.map(gap => ({ ...gap, who: toCard(gap.who, 'character') })) }),
        ...(rawPlan.uses === undefined ? {} : { uses: rawPlan.uses.map(token => {
          const handle = this.resolveCard(entries, token, 'world')
          return handle?.role === 'world' || handle?.role === 'principle' ? handle.cardId : token
        }) }),
        ...(rawPlan.pov === undefined ? {} : { pov: toCard(rawPlan.pov, 'character') }),
      },
    }
  }

  /**
   * The person's own edit of a chapter plan, saved and confirmed in one
   * gesture (the chapter page's 保存并确认, 2026-10-09). The edit IS the
   * confirmation: the person wrote this version. Only a plan not yet written
   * against takes one (a chapter in planning, or a re-plan still awaiting
   * the person) — a 用户原稿 never has a plan.
   * @param request - work id, chapter number, the raw plan (the text form, parsed by the caller).
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the fresh record, or the failure code (`unknown` names foreshadow handles that resolve to no card).
   */
  async editPlan(
    request: { readonly workId: string; readonly n: number; readonly plan: unknown },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly chapter?: ChapterRecord; readonly unknown?: readonly string[]; readonly changed?: readonly PlanField[] }> {
    this.assertAlive('editPlan')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    const rawPlan = normalizePlan(request.plan)
    if (rawPlan === undefined) return { ok: false, error: 'invalid-name' }
    const resolved = await this.resolvePlan(workId, rawPlan)
    if ('unknown' in resolved) return { ok: false, error: 'unknown-foreshadow', unknown: resolved.unknown }
    let chapter: ChapterRecord | undefined
    let previous: ChapterPlan | undefined
    const outcome = await this.mutateJson(
      await this.fileTarget(workId, WORK_FILES.chapters), session,
      raw => normalizeChapterTable(raw),
      undefined,
      (table, now) => {
        const row = table.chapters.find(candidate => candidate.n === request.n && candidate.deletedAt === undefined)
        if (row === undefined) return 'missing'
        if (row.byUser === true) return 'plan-on-draft'
        // A plan the text was already checked against stays; a re-plan that
        // still waits on the person (a rewrite) is theirs to edit.
        if (row.phase !== 'planning' && row.planConfirmedAt !== undefined) return 'not-extracted'
        previous = row.plan
        const mutable = row as { -readonly [K in keyof ChapterRecord]: ChapterRecord[K] }
        mutable.plan = resolved.plan
        mutable.planConfirmedAt = now
        delete mutable.delivery
        mutable.updatedAt = now
        chapter = { ...row }
        return table
      },
    )
    if (!outcome.ok || chapter === undefined) return { ok: false, error: outcome.ok ? 'io' : outcome.error }
    return { ok: true, chapter, changed: changedPlanFields(previous, resolved.plan) }
  }

  /**
   * The user's ✓审过 gate — the chapter-CLOSING gesture (审过是人工闸门，永远
   * 最后): extracted → reviewed. A chapter whose 对账 never ran cannot close
   * (记忆里不能有没有对过账的章); a reviewed chapter re-answers ok.
   * @param request - work id and chapter number.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the fresh record, or the failure code.
   */
  async reviewChapter(
    request: { readonly workId: string; readonly n: number },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly chapter?: ChapterRecord }> {
    this.assertAlive('reviewChapter')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    let chapter: ChapterRecord | undefined
    const outcome = await this.mutateJson(
      await this.fileTarget(workId, WORK_FILES.chapters), session,
      raw => normalizeChapterTable(raw),
      undefined,
      (table, now) => {
        const row = table.chapters.find(candidate => candidate.n === request.n && candidate.deletedAt === undefined)
        if (row === undefined) return 'missing'
        if (row.phase === 'planning') return 'not-extracted'
        if (row.phase === 'extracted') {
          const mutable = row as { -readonly [K in keyof ChapterRecord]: ChapterRecord[K] }
          mutable.phase = 'reviewed'
          mutable.updatedAt = now
        }
        chapter = { ...row }
        return table
      },
    )
    if (!outcome.ok || chapter === undefined) return { ok: false, error: outcome.ok ? 'io' : outcome.error }
    // A suspected mention outside the plan is optional (it never holds the
    // gate): left unhandled at 审过, it reads as no mention at all.
    const items = await this.readPendingItems(workId)
    if (items.some(item => isOptionalPending(item) && item.chapter === request.n && item.status === 'pending')) {
      await this.mutateJson(
        await this.fileTarget(workId, WORK_FILES.pending), session,
        raw => normalizePendingTable(raw),
        undefined,
        (table, now) => {
          for (const row of table.items) {
            if (!isOptionalPending(row) || row.chapter !== request.n || row.status !== 'pending') continue
            const mutable = row as { -readonly [K in keyof PendingItem]: PendingItem[K] }
            mutable.status = 'discarded'
            mutable.resolvedAt = now
          }
          return table
        },
      )
    }
    return { ok: true, chapter }
  }

  /**
   * The user's ★ on a foreshadow card (主线重点). The star is the user's,
   * never the engine's: it lives in the sidecar, so the card fields stay
   * what the user typed.
   * @param request - work id, the foreshadow's card id, and the new star.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns ok, or the failure code.
   */
  async starForeshadow(
    request: { readonly workId: string; readonly cardId: string; readonly starred: boolean },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    this.assertAlive('starForeshadow')
    const entries = await this.readEntries(request.workId)
    if (entries === undefined) return { ok: false, error: 'missing' }
    if (entries.roleOf.get(request.cardId) !== 'foreshadow') return { ok: false, error: 'invalid-name' }
    const outcome = await this.ensureRefs(request.workId, session, entries.board, new Map([[request.cardId, { starred: request.starred }]]))
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error ?? 'io' }
  }

  /**
   * The user's own edit of a character's 此刻 (当前态). The next 对账
   * overwrites it with what the chapter shows, as it does any 当前态.
   * @param request - work id, the character's card id, and the whole new state (empty parts clear).
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns ok, or the failure code.
   */
  async setCurrentState(
    request: { readonly workId: string; readonly cardId: string; readonly state: CurrentState },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    this.assertAlive('setCurrentState')
    const entries = await this.readEntries(request.workId)
    if (entries === undefined) return { ok: false, error: 'missing' }
    if (entries.roleOf.get(request.cardId) !== 'character') return { ok: false, error: 'invalid-name' }
    const clean = (text: string | undefined): string | undefined => {
      const trimmed = text?.trim().slice(0, 200)
      return trimmed === undefined || trimmed === '' ? undefined : trimmed
    }
    const where = clean(request.state.where)
    const now = clean(request.state.state)
    const concern = clean(request.state.concern)
    const currentState: CurrentState = {
      ...(where === undefined ? {} : { where }),
      ...(now === undefined ? {} : { state: now }),
      ...(concern === undefined ? {} : { concern }),
    }
    const outcome = await this.ensureRefs(request.workId, session, entries.board, new Map([[request.cardId, { currentState }]]))
    return outcome.ok ? { ok: true } : { ok: false, error: outcome.error ?? 'io' }
  }

  /**
   * The user's ✓确认计划 gate (规划环的确认闸门): stamps `planConfirmedAt`
   * on a chapter that HAS a plan. Idempotent — a confirmed plan re-answers
   * ok; a chapter with no plan refuses (there is nothing to confirm).
   * @param request - work id and chapter number.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the fresh record, or the failure code.
   */
  async confirmChapterPlan(
    request: { readonly workId: string; readonly n: number; readonly byAgent?: boolean },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError; readonly chapter?: ChapterRecord }> {
    this.assertAlive('confirmChapterPlan')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    // The agent recording the person's chat approval: only once the person has
    // spoken since the plan was put to them (the page's ✓ is the person's own).
    const userSeq = request.byAgent === true ? latestUserSeq(session) : undefined
    let chapter: ChapterRecord | undefined
    const outcome = await this.mutateJson(
      await this.fileTarget(workId, WORK_FILES.chapters), session,
      raw => normalizeChapterTable(raw),
      undefined,
      (table, now) => {
        const row = table.chapters.find(candidate => candidate.n === request.n && candidate.deletedAt === undefined)
        if (row === undefined) return 'missing'
        if (row.plan === undefined) return 'invalid-name'
        if (row.planConfirmedAt === undefined && request.byAgent === true && row.planAsk !== undefined
          && row.planAsk.session === String(session?.id) && userSeq !== undefined && userSeq <= row.planAsk.userSeq) {
          return 'plan-unseen'
        }
        if (row.planConfirmedAt === undefined) {
          const mutable = row as { -readonly [K in keyof ChapterRecord]: ChapterRecord[K] }
          mutable.planConfirmedAt = now
          mutable.updatedAt = now
        }
        chapter = { ...row }
        return table
      },
    )
    if (!outcome.ok || chapter === undefined) return { ok: false, error: outcome.ok ? 'io' : outcome.error }
    return { ok: true, chapter }
  }

  /* -------------------------------------------------------------- ledger */

  /**
   * The 伏笔沉睡榜 + 健康度 over the kept foreshadow cards: live ones sorted
   * longest-slept first (the maintenance meeting's agenda), resolved ones with
   * answers, and the health counts (活跃/超期⚠/已揭/弃置). 超期 = slept
   * past the threshold ({@link isOverdue}: starred 4, otherwise 6). The kept
   * relations ride along, 可升 first, so a maintenance pass sees the pairs
   * waiting for their key scene.
   * @param request - the work id.
   * @returns the ledger rows and counts, or the failure code.
   */
  async ledger(request: { readonly workId: string }): Promise<LedgerResult> {
    this.assertAlive('ledger')
    const entries = await this.readEntries(request.workId)
    if (entries === undefined) return { ok: false, error: 'missing', active: [], resolved: [], counts: { active: 0, overdue: 0, resolved: 0, abandoned: 0 }, relations: [], currentChapter: 0 }
    const kept = entries.foreshadows.filter(view => view.cardStatus === 'kept')
    const active = sortBySleep(kept.filter(isLiveForeshadow))
    const resolved = kept.filter(view => view.state === '已揭晓')
    return {
      ok: true,
      active,
      resolved,
      counts: {
        active: active.length,
        overdue: active.filter(isOverdue).length,
        resolved: resolved.length,
        abandoned: kept.filter(view => view.state === '已放弃').length,
      },
      relations: entries.relations.filter(view => view.cardStatus === 'kept').sort((a, b) => Number(b.ready) - Number(a.ready)),
      currentChapter: entries.currentChapter,
    }
  }

  /**
   * What the newest 对账 did, card by card — the 设定 face's 最近更新 (only
   * the newest: the person who looked and said nothing has accepted it,
   * 2026-10-09). Read back from the journals the import wrote (card history,
   * mentions, experiences, the relation journal), from the import's start on.
   * @param request - the work id.
   * @returns the chapter, its title, when, and the notes per card id.
   */
  async recentUpdates(request: { readonly workId: string }): Promise<NovelRecentResult> {
    this.assertAlive('recentUpdates')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return { ok: false, error: 'invalid-name', cards: {} }
    const latest = (await this.readChapters(id))
      .filter(row => row.extractedAt !== undefined && (row.phase === 'extracted' || row.phase === 'reviewed'))
      .sort((a, b) => b.extractedAt!.localeCompare(a.extractedAt!))[0]
    if (latest === undefined) return { ok: true, cards: {} }
    const n = latest.n
    const at = latest.extractedAt!
    const [history, mentions, experiences, journal, entries] = await Promise.all([
      this.listHistory({ workId: id }), this.listMentions({ workId: id }), this.listExperiences({ workId: id }),
      this.listRelationJournal({ workId: id }), this.readEntries(id),
    ])
    const cards = new Map<string, RecentNote[]>()
    const note = (cardId: string, entry: RecentNote): void => {
      if (entries !== undefined && !entries.board.cards.some(card => card.id === cardId && card.status !== 'archived')) return
      cards.set(cardId, [...cards.get(cardId) ?? [], entry])
    }
    const fresh = (row: { readonly chapter: number; readonly createdAt: string }): boolean => row.chapter === n && row.createdAt >= at
    for (const cardId of latest.newCards ?? []) {
      const evidence = entries?.annotations.notes[cardId]?.evidenceInText
      note(cardId, { kind: 'create', ...(evidence === undefined ? {} : { text: evidence }) })
    }
    for (const entry of history) {
      if (!fresh(entry) || entry.source === 'user') continue
      if (entry.kind === 'create') {
        if (!cards.get(entry.cardId)?.some(item => item.kind === 'create')) {
          note(entry.cardId, { kind: 'create', ...(entry.evidence === undefined ? {} : { text: entry.evidence }) })
        }
        continue
      }
      for (const change of entry.changes) note(entry.cardId, { kind: 'field', field: change.field, text: change.value })
    }
    for (const entry of mentions) {
      if (!fresh(entry)) continue
      const text = entry.evidence ?? entry.note
      note(entry.foreshadowId, { kind: 'mention', mention: entry.kind, ...(text === undefined ? {} : { text }) })
    }
    for (const entry of experiences) if (fresh(entry)) note(entry.characterId, { kind: 'experience', text: entry.entry })
    for (const entry of journal) {
      if (!fresh(entry)) continue
      if (entry.kind === 'points') note(entry.relationId, { kind: 'points', delta: entry.delta, ...(entry.evidence === undefined ? {} : { text: entry.evidence }) })
      else if (entry.kind === 'stage') note(entry.relationId, { kind: 'stage', text: entry.stage })
    }
    // A card this 对账 created leads with that, whatever else it did.
    for (const [cardId, notes] of cards) {
      const created = notes.find(item => item.kind === 'create')
      if (created !== undefined) cards.set(cardId, [created, ...notes.filter(item => item !== created)])
    }
    return { ok: true, chapter: n, title: latest.title, at, cards: Object.fromEntries(cards) }
  }

  /**
   * The 故事日志: the kept foreshadow, relation, character and world cards
   * that have entered the story, laid out over the chapters, for the timeline
   * page. A card no chapter touches (not reconciled, not planned) is still
   * an inspiration card and stays off the log. A chapter's marks come
   * from the journals once the 对账 has run; before that (planning / writing)
   * only its plan speaks, and those marks come back `planned`. A canvas edit
   * not yet synced into the history shows as 你改的 at the current chapter —
   * the page is a read, so it never writes the sync itself.
   * @param request - the work id.
   * @returns the chapters and the four bands, or the failure code.
   */
  async storyLog(request: { readonly workId: string }): Promise<StoryLogResult> {
    this.assertAlive('storyLog')
    const empty: StoryLogResult = { ok: false, error: 'missing', chapters: [], foreshadows: [], relations: [], characters: [], world: [] }
    const entries = await this.readEntries(request.workId)
    if (entries === undefined) return empty
    const workId = entries.board.id
    const [rows, mentions, journal, history, experiences] = await Promise.all([
      this.listChapters({ workId }), this.listMentions({ workId }), this.listRelationJournal({ workId }),
      this.listHistory({ workId }), this.listExperiences({ workId }),
    ])
    const unsettled = rows.filter(row => row.phase === 'planning' || row.phase === 'writing')
    const cards = new Map(entries.board.cards.map(card => [card.id, card]))
    const historyOf = (cardId: string, role: EntryRole, plot: Record<string, string>): HistoryEntry[] => {
      const own = history.filter(entry => entry.cardId === cardId)
      const before = entries.annotations.notes[cardId]?.plot
      if (entries.annotations.historySince === undefined || before === undefined) return own
      const changes = plotDiff(role, before, plot)
      if (changes.length === 0) return own
      return [...own, { cardId, chapter: entries.currentChapter, source: 'user', kind: 'change', changes, createdAt: '' }]
    }
    // A chapter extracted before the mention and experience journals existed
    // left no entries there; the card's source chapter (the 第n章 anchor the
    // extract stamps on every card it writes) still says where it came in.
    const originOf = (cardId: string): number | undefined => {
      const source = cards.get(cardId)?.source
      if (source?.type !== 'file') return undefined
      const row = rows.find(item => item.chapter.file === basename(source.ref))
      return row === undefined || unsettled.includes(row) ? undefined : row.chapter.n
    }

    const foreshadows = entries.foreshadows.filter(view => view.cardStatus === 'kept').map((view): StoryForeshadow => {
      const marks: StoryForeshadow['marks'][number][] = mentions
        .filter(entry => entry.foreshadowId === view.cardId)
        .map(entry => ({ chapter: entry.chapter, kind: entry.kind, planned: false, ...(entry.note === undefined ? {} : { note: entry.note }) }))
      for (const row of unsettled) {
        for (const op of row.chapter.plan?.foreshadowOps ?? []) {
          const handle = this.resolveCard(entries, op.id, 'foreshadow')
          if (handle?.cardId !== view.cardId) continue
          marks.push({ chapter: row.chapter.n, kind: OP_TO_MENTION[op.op], planned: true, ...(op.note === undefined ? {} : { note: op.note }) })
        }
      }
      const origin = originOf(view.cardId)
      if (origin !== undefined && !marks.some(mark => mark.kind === 'planted')) marks.push({ chapter: origin, kind: 'planted', planned: false })
      return { ...view, marks: marks.sort((a, b) => a.chapter - b.chapter) }
    }).filter(view => view.marks.length > 0)

    const nameOf = (cardId: string): string => entries.characters.find(view => view.cardId === cardId)?.name ?? cardId
    const relations = entries.relations.filter(view => view.cardStatus === 'kept').map((view): StoryRelation => ({
      ...view, names: view.pair.map(nameOf), journal: journal.filter(entry => entry.relationId === view.cardId),
    })).filter(view => view.journal.length > 0 || originOf(view.cardId) !== undefined)

    const characters = entries.characters.filter(view => view.cardStatus === 'kept').map((view): StoryCharacter => {
      const plot = plotOf('character', cards.get(view.cardId)?.fields, view.currentState)
      const named = (who: string | undefined): boolean => who !== undefined && (who === view.cardId || who === view.name || who === view.ref)
      const appearances: StoryAppearance[] = []
      for (const row of rows) {
        const plan = row.chapter.plan
        const cast = plan?.cast.find(member => named(member.who))
        const pov = named(plan?.pov)
        const lived = experiences.filter(entry => entry.characterId === view.cardId && entry.chapter === row.chapter.n).map(entry => entry.entry)
        if (cast === undefined && !pov && lived.length === 0) continue
        appearances.push({
          chapter: row.chapter.n, pov, planned: unsettled.includes(row), experiences: lived,
          ...(cast?.role === undefined ? {} : { role: cast.role }),
        })
      }
      const origin = originOf(view.cardId)
      if (origin !== undefined && !appearances.some(at => at.chapter === origin)) {
        appearances.push({ chapter: origin, pov: false, planned: false, experiences: [] })
        appearances.sort((a, b) => a.chapter - b.chapter)
      }
      return { cardId: view.cardId, ref: view.ref, name: view.name, plot, history: historyOf(view.cardId, 'character', plot), appearances }
    }).filter(view => view.appearances.length > 0)

    // A world card is in the story once a reconciled chapter found it (or it came in from one).
    const settled = new Set(rows.filter(row => !unsettled.includes(row)).flatMap(row => row.chapter.settings ?? []))
    const world = entries.rules.filter(view => view.role === 'world' && view.status === 'kept' && (settled.has(view.cardId) || originOf(view.cardId) !== undefined)).map((view): StoryCard => {
      const plot = plotOf('world', cards.get(view.cardId)?.fields)
      return { cardId: view.cardId, ref: view.ref, name: view.name ?? leadClause(plot['rule']) ?? view.ref, plot, history: historyOf(view.cardId, 'world', plot), ...(view.sort === undefined ? {} : { sort: view.sort }) }
    })

    return {
      ok: true,
      chapters: rows.map(row => ({ n: row.chapter.n, title: row.chapter.title, phase: row.phase })),
      foreshadows, relations, characters, world,
    }
  }

  /* --------------------------------------------------------------- brief */

  /**
   * Gather everything one brief renders (the async half; brief.ts renders
   * synchronously from this). Only kept cards feed it — a card the canvas
   * holds as a proposal is not the user's yet. The target chapter: the explicit n, else the newest
   * chapter still planning (the one being planned/written), else the newest
   * chapter overall — none at all is a guidance error, never a throw.
   * @param request - work id and optional chapter number.
   * @returns the render data, or the failure code.
   */
  async gatherBrief(request: {
    readonly workId: string
    readonly chapter?: number
    /**
     * Which brief the data is for: write and plan pick the settings carried
     * in full — the plan's 用到的设定, the settings the last two chapters'
     * 对账 found, and the names the plan (write) or also the latest two
     * recaps (plan) mention — the rest go by name. Absent:
     * every setting in full, as before 2026-11-01.
     */
    readonly for?: 'write' | 'plan'
  }): Promise<{
    readonly ok: boolean
    readonly error?: NovelError
    readonly data?: BriefData
  }> {
    this.assertAlive('gatherBrief')
    const meta = await this.readWorkMeta(request.workId)
    const entries = await this.readEntries(request.workId)
    if (meta === undefined || entries === undefined) return { ok: false, error: 'missing' }
    const chapters = [...await this.readChapters(meta.id)].sort((a, b) => a.seq - b.seq || a.n - b.n)
    const target = request.chapter !== undefined
      ? chapters.find(candidate => candidate.n === request.chapter)
      : [...chapters].reverse().find(candidate => candidate.phase === 'planning') ?? chapters[chapters.length - 1]
    if (target === undefined) return { ok: false, error: 'missing' }
    const experiences = await this.listExperiences({ workId: meta.id })
    const rules = entries.rules.filter(view => view.status === 'kept')
    const foreshadows = entries.foreshadows.filter(view => view.cardStatus === 'kept')
    const roster = entries.characters.filter(view => view.cardStatus === 'kept')
    const relations = entries.relations.filter(view => view.cardStatus === 'kept')
    const inSceneIds = new Set([...(target.plan?.cast ?? []).map(member => member.who), ...(target.plan?.pov === undefined ? [] : [target.plan.pov])])
    const inScene = roster.filter(view => inSceneIds.has(view.cardId) || inSceneIds.has(view.name) || inSceneIds.has(view.ref))
    const previous = chapters.filter(candidate => candidate.seq < target.seq)
    const previousChapter = previous[previous.length - 1]
    const previousTail = previousChapter === undefined ? undefined : tailOf(await this.readChapterBody(meta, previousChapter))
    const worldRules = rules.filter(view => view.role === 'world')
    // The settings the last two reconciled chapters used ride along either
    // way: the next chapter picks up where those left off.
    const carried = [...target.plan?.uses ?? [], ...previous.slice(-2).flatMap(candidate => candidate.settings ?? [])]
    const workingRules = request.for === 'write'
      ? workingRulesOf(worldRules, carried, planWords(target.plan))
      : request.for === 'plan'
        ? workingRulesOf(worldRules, carried, [
          planWords(target.plan),
          ...previous.slice(-2).map(candidate => candidate.recap ?? ''),
          previousTail ?? '',
        ].join('\n'))
        : undefined
    // The memory half (2026-11-01): the in-scene characters' minds and the timeline.
    const minds = await this.listMinds({ workId: meta.id })
    const mindOf = (characterId: string): CharacterMind | undefined => {
      const own = minds.filter(row => row.characterId === characterId && (row.origin === 'manual' || row.chapter < target.n + (target.phase === 'planning' ? 0 : 1)))
      const intent = own.filter(row => row.kind === 'intent').at(-1)?.text
      const beliefs = own.filter(row => row.kind === 'belief').slice(-5).map(row => ({ text: row.text, chapter: row.chapter, ...(row.source === undefined ? {} : { source: row.source }), ...(row.origin === undefined ? {} : { origin: row.origin }), ...(row.from === undefined ? {} : { from: entries.characters.find(view => view.cardId === row.from)?.name ?? row.from }) }))
      return intent === undefined && beliefs.length === 0 ? undefined : { ...(intent === undefined ? {} : { intent }), beliefs }
    }
    const { events, doc } = await this.allEvents(meta.id)
    const ideas = await this.readIdeas(meta.id)
    const names: Record<string, string> = {}
    for (const view of entries.characters) names[view.cardId] = view.name
    for (const view of entries.rules) if (view.name !== undefined) names[view.cardId] = view.name
    // A resolved reveal sits in the ledger with its answer; the story-time list is the stored events.
    const happened = events.filter(event => event.status === 'happened' && event.foreshadowId === undefined).sort((a, b) => a.order - b.order)
    const pins = doc.pins?.chapter === target.n ? doc.pins : undefined
    const outline = await this.readOutline(meta.id)
    const candidates = recall(events, target.n - 1, {
      ...(pins === undefined ? {} : { prefer: pins.prefer, block: pins.block }),
      ...(outline.sheet.protagonist === undefined ? {} : { pov: outline.sheet.protagonist }),
    }).map(row => ({ event: row.event, tier: row.parts.tier, reason: tierReason(row.event, row.parts) }))
    const advancing = (target.plan?.advances ?? []).map(id => events.find(event => event.id === id)).filter((event): event is StoryEvent => event !== undefined)
      .map(event => ({
        event,
        causes: (event.causes ?? []).map(id => events.find(candidate => candidate.id === id)).filter((cause): cause is StoryEvent => cause !== undefined),
        ideas: ideas.ideas.filter(idea => idea.eventId === event.id && idea.writtenIn === undefined).map(idea => idea.text),
      }))
    const timeline = { recent: happened.slice(-6), future: doc.events.filter(isFuture), candidates, advancing, names }
    const recentOf = (cardId: string): ExperienceEntry[] => {
      const lived = happened.filter(event => event.who?.includes(cardId) === true && (event.chapters ?? []).length > 0)
        .map((event): ExperienceEntry => ({ characterId: cardId, chapter: event.chapters![0]!, entry: event.title, createdAt: event.createdAt }))
      const told = new Set(lived.map(row => row.chapter))
      const old = experiences.filter(entry => entry.characterId === cardId && !told.has(entry.chapter))
      return [...old, ...lived].sort((a, b) => a.chapter - b.chapter).slice(-3)
    }
    return {
      ok: true,
      data: {
        workTitle: meta.title,
        target,
        timeline,
        canonRules: worldRules,
        ...(workingRules === undefined ? {} : { workingRules }),
        principles: rules.filter(view => view.role === 'principle'),
        activeForeshadows: sortBySleep(foreshadows.filter(isLiveForeshadow)),
        unplantedForeshadows: foreshadows.filter(view => view.state === '未埋'),
        resolvedForeshadows: foreshadows.filter(view => view.state === '已揭晓'),
        allForeshadows: entries.foreshadows,
        currentChapter: entries.currentChapter,
        inScene: inScene.map(character => ({
          character,
          // What they lived through comes from the timeline (2026-11-02: 对账 no longer writes a separate
          // 人物经历); chapters reconciled before that keep their old entries until events cover them.
          recent: recentOf(character.cardId),
          ...(mindOf(character.cardId) === undefined ? {} : { mind: mindOf(character.cardId)! }),
        })),
        roster,
        relations,
        inSceneRelations: inSceneIds.size === 0
          ? relations
          : relations.filter(view => view.pair.length === 2 && view.pair.every(id => inScene.some(character => character.cardId === id))),
        previousRecaps: previous.filter(candidate => candidate.recap !== undefined),
        ...(previousTail === undefined ? {} : { previousTail }),
        outline: await this.readOutline(meta.id),
        chapters,
      },
    }
  }

  /* -------------------------------------------------------------- extract */

  /**
   * The prepare half of 对账: the C-variant material pack (chapter body in
   * full, plan, the live-foreshadow whitelist, the roster, the output
   * schema). The gate is a body the memory has not read: 写作中 (stored
   * planning + a non-empty manuscript) or 待对账 (the body changed since its
   * last 对账, 审过 included). Nothing to reconcile without a body; a chapter
   * whose memory already matches its text is refused. A 用户原稿 goes out
   * without a plan, whatever its row still carries. Delegating the pack to
   * the subagent is the main agent's job; the store never delegates.
   * @param request - work id and chapter number.
   * @returns the pack text plus the whitelist (card ids), or the failure code.
   */
  async extractPrepare(request: { readonly workId: string; readonly n: number }): Promise<{
    readonly ok: boolean
    readonly error?: NovelError
    readonly text?: string
    readonly foreshadowIds?: readonly string[]
    readonly characterIds?: readonly string[]
  }> {
    this.assertAlive('extractPrepare')
    const meta = await this.readWorkMeta(request.workId)
    if (meta === undefined) return { ok: false, error: 'missing' }
    const chapter = (await this.readChapters(meta.id)).find(candidate => candidate.n === request.n)
    if (chapter === undefined) return { ok: false, error: 'missing' }
    const body = await this.readChapterBody(meta, chapter)
    if (!reconcilable(chapter, body)) return { ok: false, error: 'not-reviewed' }
    const gathered = await this.gatherBrief({ workId: meta.id, chapter: chapter.n })
    if (!gathered.ok || gathered.data === undefined) return { ok: false, error: gathered.error ?? 'io' }
    const { plan: _plan, ...unplanned } = gathered.data.target
    const data = chapter.byUser === true ? { ...gathered.data, target: unplanned } : gathered.data
    return {
      ok: true,
      text: renderExtractBrief(data, body),
      foreshadowIds: [...gathered.data.activeForeshadows, ...gathered.data.unplantedForeshadows].map(view => view.cardId),
      characterIds: gathered.data.roster.map(view => view.cardId),
    }
  }

  /**
   * The import half of 对账 — plugin service code, trusting no model (the
   * five gates of proposal §5):
   *   1. evidence grep: every item's quote must appear in the chapter body,
   *      else dropped with a log entry (anti-fabrication);
   *   2. foreshadow refs must resolve to a kept, unsettled foreshadow card,
   *      else dropped;
   *   3. new rules, foreshadows and characters land as live cards, marked
   *      new (✦) on the board — the user edits or archives (✗)
   *      what is wrong;
   *   4. high-confidence journal lines land automatically; medium/low ones
   *      go to the pending queue;
   *   5. plan operations verify against the recorded mentions; a planned op
   *      with no touch lands in pending as 计划落空 (「忘了还是改主意」是人答
   *      的题), and every journal mention carries its planned flag.
   *      Plan beats the subagent found (evidence-gated like everything else)
   *      land on the chapter's delivery; a missed beat is a reminder only.
   * @param request - work id, chapter number, the subagent's strict JSON.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the reconciliation report, or the failure code.
   */
  async extractImport(
    request: { readonly workId: string; readonly n: number; readonly payload: ExtractPayload },
    session: Session | undefined,
  ): Promise<ImportReport> {
    this.assertAlive('extractImport')
    const empty = {
      settled: false, linked: 0, verified: 0, missed: 0, beats: { delivered: 0, missed: 0 }, pending: 0,
      dropped: [] as ImportDrop[], applied: [] as { kind: PendingKind; line: string }[], planMisses: [] as string[],
      newCards: [] as { cardId: string; role: EntryRole; text: string }[],
    }
    const canvas = this.canvas
    const meta = await this.readWorkMeta(request.workId)
    const entries = await this.readEntries(request.workId)
    if (canvas === undefined || meta === undefined || entries === undefined) return { ok: false, error: 'missing', ...empty }
    const id = meta.id
    const chapter = (await this.readChapters(id)).find(candidate => candidate.n === request.n)
    if (chapter === undefined) return { ok: false, error: 'missing', ...empty }
    const body = await this.readChapterBody(meta, chapter)
    if (!reconcilable(chapter, body)) return { ok: false, error: 'not-reviewed', ...empty }
    const { payload } = request

    // The settle gate: when most quotes miss the text, the payload was not
    // read off this chapter (spliced or paraphrased quotes) — nothing lands
    // and the chapter stays open, so the corrected payload imports cleanly.
    const quoted: [string, readonly { readonly evidence_in_text?: unknown }[] | undefined][] = [
      ['memory', payload.memories], ['mention', payload.foreshadow_mentions], ['new-foreshadow', payload.new_foreshadows],
      ['new-character', payload.new_characters], ['experience', payload.experiences], ['relation', payload.relation_points],
      ['relation', payload.relation_milestones], ['relation', payload.relation_changes], ['new-relation', payload.new_relations],
      ['beat', payload.beats_delivered], ['info-gap', payload.info_gaps_closed],
      ['event', payload.events], ['event', payload.event_progress], ['event', payload.preconditions_met],
      ['belief', payload.beliefs], ['belief', payload.intents],
    ]
    const misses: ImportDrop[] = []
    let quotes = 0
    for (const [kind, items] of quoted) {
      for (const raw of items ?? []) {
        if (typeof raw !== 'object' || raw === null) continue
        quotes += 1
        if (evidenceInBody(body, cleanText(raw.evidence_in_text, EVIDENCE_MAX))) continue
        const text = typeof raw.evidence_in_text === 'string' ? raw.evidence_in_text.trim() : ''
        misses.push({ kind, reason: evidenceMiss(raw.evidence_in_text), ref: text.length > 24 ? `${text.slice(0, 24)}…` : text })
      }
    }
    if (misses.length > 0 && misses.length * 2 > quotes) return { ...empty, ok: true, dropped: misses }

    const dropped: ImportDrop[] = []
    const report = { verified: 0, missed: 0, beats: { delivered: 0, missed: 0 } }
    const planMisses: string[] = []
    const toPending: { kind: PendingKind; confidence?: 'medium' | 'low'; chapter?: number; reason: string; evidenceInText?: string; payload: PendingPayload }[] = []
    // 2026-10-09: 对账 asks nothing. What used to wait in 待审 (信息差, relation
    // moves, a setting the chapter words differently) is applied after the
    // import's own writes, through the same doors an accept took; the answer
    // lists it, and the person corrects a card if it is wrong.
    const pend = (item: (typeof toPending)[number]): void => { toPending.push(item) }
    const confidenceOf = (raw: unknown): Confidence => raw === 'high' ? 'high' : raw === 'low' ? 'low' : 'medium'
    const foreshadowOf = new Map(entries.foreshadows.map(view => [view.cardId, view]))
    const whitelist = new Set(entries.foreshadows
      .filter(view => view.cardStatus === 'kept' && (isLiveForeshadow(view) || view.state === '未埋'))
      .map(view => view.cardId))
    // Experiences may name any live character, including one
    // this very import lands (its id joins below, once the card exists).
    const roster = new Set(entries.characters.filter(view => view.cardStatus !== 'archived').map(view => view.cardId))
    const newCharacterIds = new Map<string, string>()
    const asForeshadow = (token: unknown): string | undefined => {
      const handle = this.resolveCard(entries, token, 'foreshadow')
      return handle?.role === 'foreshadow' ? handle.cardId : undefined
    }
    const asCharacter = (token: unknown): string | undefined => {
      const named = newCharacterIds.get(cleanText(token, 80) ?? '')
      if (named !== undefined) return named
      const handle = this.resolveCard(entries, token, 'character')
      return handle?.role === 'character' ? handle.cardId : undefined
    }
    const now = new Date().toISOString()
    const source: NovelCardSource = { type: 'file', ref: join(meta.workspace ?? '', meta.title, chapter.file), title: `第${chapter.n}章` }

    // The world cards this chapter was found to use (linked existing ones, then the new ones it lands).
    const settings: string[] = []
    // The card writes this import will make (gate 3), collected first and landed below.
    const cardWrites: { role: EntryRole; sort?: SettingSort; fields: Record<string, NovelFieldValue>; note: CardNote; comment: string; ref: string }[] = []
    const board0HasShelves = entries.board.categories.some(category => (SETTING_SORT_KEYS as string[]).includes(category.role ?? ''))
    // A name a live card or an earlier row of this payload already holds is a duplicate, never a second card.
    const seenNames = new Set<string>()
    const duplicateOf = (role: EntryRole, name: string): string | undefined => {
      const key = `${role}:${role === 'world' ? settingNameKey(name) : name}`
      if (seenNames.has(key)) return '本次已提过'
      seenNames.add(key)
      const existing = namesake(entries, role, name)
      return existing === undefined ? undefined : `已有 ${existing.ref}`
    }
    const settingRules = (): RuleView[] => [
      ...entries.rules,
      ...cardWrites.flatMap((write, index): RuleView[] => write.role !== 'world' ? [] : [{
        cardId: `batch:${index}`, ref: write.ref, role: 'world', name: String(write.fields['name']),
        text: String(write.fields[MAIN_FIELD.world]), status: 'kept', ...(write.sort === undefined ? {} : { sort: write.sort }),
      }]),
    ]

    // World rules and principles: evidence first (gate 1), then a live card quoting its line.
    for (const raw of payload.memories ?? []) {
      const content = cleanText(raw.content)
      if (content === undefined) continue
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'memory', reason: evidenceMiss(raw.evidence_in_text), ref: content.slice(0, 30) })
        continue
      }
      const role: EntryRole = cleanText(raw.kind, 10) === '原则' ? 'principle' : 'world'
      const fields: Record<string, NovelFieldValue> = { [MAIN_FIELD[role]]: content }
      let sort: SettingSort | undefined
      if (role === 'world') {
        const name = bareName(cleanText(raw.name, 80)) ?? settingNameOf(content)
        const ref = cleanText(raw.ref, 40)
        const handle = ref === undefined ? undefined : this.resolveCard(entries, ref, 'world')
        if (ref !== undefined && handle?.role !== 'world') {
          dropped.push({ kind: 'memory', reason: 'id-not-in-ledger', ref })
          continue
        }
        const named = handle === undefined ? undefined : entries.rules.find(rule => rule.cardId === handle.cardId)
        // An explicit ref wins over the chapter's descriptive name. Otherwise
        // exact names still link and append; only new differences are written.
        const existing = handle === undefined ? namesake(entries, role, name) : { cardId: handle.cardId, ref: named?.ref ?? ref! }
        if (existing !== undefined) {
          if (!settings.includes(existing.cardId)) settings.push(existing.cardId)
          const card = entries.board.cards.find(candidate => candidate.id === existing.cardId)
          const rule = squashText(card === undefined ? '' : mainTextOf(card, 'world'))
          const said = squashText(content)
          if ((rule === '' || !rule.includes(said)) && (rule === '' || !said.includes(rule))) {
            pend({
              kind: 'setting', chapter: chapter.n, reason: `补进设定 ${existing.ref}「${named?.name ?? name}」：这章写的是「${content}」，和卡上原来的说法不完全一样，已补在卡上`,
              payload: { cardId: existing.cardId, content }, evidenceInText: evidence!,
            })
          }
          continue
        }
        const duplicate = duplicateOf(role, name)
        if (duplicate !== undefined) {
          dropped.push({ kind: 'memory', reason: 'duplicate', ref: `${name}（${duplicate}）` })
          continue
        }
        const kind = cleanText(raw.world_kind, 10)
        const suspected = suspectedSettingDuplicate(settingRules(), name)
        if (suspected !== undefined) {
          pend({
            kind: 'duplicate', chapter: chapter.n, reason: `疑似重复「${name}」：${suspected.reason}。选择一张卡合并会追加差异，另建会保留为独立设定`,
            payload: {
              ...(suspected.rule === undefined ? {} : { cardId: suspected.rule.cardId }),
              ...(suspected.candidates.length === 0 ? {} : { candidateIds: suspected.candidates.map(rule => rule.cardId), candidateNames: suspected.candidates.map(rule => rule.name ?? rule.ref) }),
              content, name, ...(kind === undefined ? {} : { worldKind: kind }),
            }, evidenceInText: evidence!,
          })
          continue
        }
        fields['name'] = name
        sort = settingSortOf(kind)
        // Only the old 世界 category has a 类型 field; a board on shelves files the card by shelf.
        if (kind !== undefined && WORLD_KINDS.includes(kind) && !board0HasShelves) fields['kind'] = kind
      }
      cardWrites.push({
        role, ...(sort === undefined ? {} : { sort }), fields, note: { evidenceInText: evidence! },
        comment: `第${chapter.n}章：「${evidence}」`, ref: String(fields['name'] ?? content.slice(0, 30)),
      })
    }

    // Mentions: whitelist (gate 2) + evidence (gate 1); high records, medium/low pends.
    const recordedMentions: { id: string; kind: MentionEntry['kind'] }[] = []
    const journalLines: Record<string, unknown>[] = []
    const touch = new Map<string, { readonly kind: MentionEntry['kind']; readonly answer?: string }>()
    // 用户原稿 was never planned: nothing to verify, no plan flags on its mentions.
    const plan = chapter.byUser === true ? undefined : chapter.plan
    const plannedIds = new Set((plan?.foreshadowOps ?? []).map(op => asForeshadow(op.id)).filter(Boolean))
    for (const raw of payload.foreshadow_mentions ?? []) {
      const kind = cleanText(raw.kind, 20)
      const mentionKind = kind === 'planted' || kind === 'advanced' || kind === 'hinted' || kind === 'resolved' ? kind : undefined
      if (raw.foreshadow_id === undefined || mentionKind === undefined) continue
      const foreshadowId = asForeshadow(raw.foreshadow_id)
      if (foreshadowId === undefined || !whitelist.has(foreshadowId)) {
        dropped.push({ kind: 'mention', reason: 'id-not-in-ledger', ref: String(raw.foreshadow_id) })
        continue
      }
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'mention', reason: evidenceMiss(raw.evidence_in_text), ref: foreshadowOf.get(foreshadowId)?.ref ?? foreshadowId })
        continue
      }
      const confidence = confidenceOf(raw.confidence)
      const note = cleanText(raw.note, 200)
      const answer = cleanText(raw.answer, 500)
      // A mention of a foreshadow the confirmed plan moved records whatever
      // the confidence: the person already agreed to it in the plan, and a
      // second ask in 待审 was the same question twice (2026-10-09).
      // A low-confidence guess outside the plan is left out; everything else
      // records (a planned one whatever the confidence: the plan already asked).
      if (confidence === 'low' && !plannedIds.has(foreshadowId)) continue
      recordedMentions.push({ id: foreshadowId, kind: mentionKind })
      touch.set(foreshadowId, { kind: mentionKind, ...(answer === undefined ? {} : { answer }) })
      journalLines.push({
        foreshadowId, chapter: chapter.n, kind: mentionKind,
        planned: plannedIds.has(foreshadowId),
        ...(note === undefined ? {} : { note }),
        ...(evidence === undefined ? {} : { evidence }),
        createdAt: now,
      } satisfies Record<string, unknown>)
    }

    // Gate 3: new foreshadows and characters land as live cards (evidence still greps — gate 1).
    let newForeshadows = 0
    for (const raw of payload.new_foreshadows ?? []) {
      const question = cleanText(raw.question, 200)
      if (question === undefined) continue
      // A question the ledger already holds (a re-对账 finding its own earlier plant) is not new.
      if (entries.foreshadows.some(view => view.cardStatus !== 'archived' && squashText(view.question) === squashText(question))) continue
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'new-foreshadow', reason: evidenceMiss(raw.evidence_in_text), ref: question.slice(0, 30) })
        continue
      }
      newForeshadows += 1
      cardWrites.push({
        role: 'foreshadow', fields: { question, status: '已埋', plantedAt: chapter.n },
        note: { evidenceInText: evidence! },
        comment: `第${chapter.n}章新埋：「${evidence}」`, ref: question.slice(0, 30),
      })
    }
    for (const raw of payload.new_characters ?? []) {
      const name = bareName(cleanText(raw.name, 80))
      if (name === undefined) continue
      // A character the board already has (from an earlier chapter, say) is not new: the
      // experiences below still reach it by name, and no second card is made.
      if (duplicateOf('character', name) !== undefined) continue
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'new-character', reason: evidenceMiss(raw.evidence_in_text), ref: name })
        continue
      }
      const identity = cleanText(raw.identity, 200)
      cardWrites.push({
        role: 'character', fields: { name, ...(identity === undefined ? {} : { identity }) },
        note: { evidenceInText: evidence! },
        comment: `第${chapter.n}章登场：「${evidence}」`, ref: name,
      })
    }

    // Gate 5: plan verification against what the chapter actually touched.
    // A missed op is a question for the person (pending); a missed beat only
    // shows on the chapter's delivery line.
    const opsDelivered: boolean[] = []
    for (const op of plan?.foreshadowOps ?? []) {
      const wanted = OP_TO_MENTION[op.op]
      const opId = op.id === undefined ? undefined : asForeshadow(op.id)
      const touched = opId === undefined ? [] : recordedMentions.filter(mention => mention.id === opId)
      const exact = touched.some(mention => mention.kind === wanted)
      const anyTouch = touched.length > 0 || (op.op === '新埋' && newForeshadows > 0)
      opsDelivered.push(exact || anyTouch)
      if (exact || anyTouch) {
        report.verified += 1
      } else {
        report.missed += 1
        // A reminder, never a question: the plan block marks it ✗ and the answer names it.
        const label = opId !== undefined
          ? ` [${foreshadowOf.get(opId)?.ref ?? opId}]`
          : op.id !== undefined ? ` [${op.id}]` : op.question === undefined ? '' : ` [${op.question}]`
        planMisses.push(`${op.op}${label}`)
      }
    }
    const beatsSeen = new Set<number>()
    for (const raw of payload.beats_delivered ?? []) {
      const beat = cleanNumber(raw.beat)
      if (beat === undefined || !Number.isInteger(beat) || beat < 1 || beat > (plan?.beats.length ?? 0)) continue
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'beat', reason: evidenceMiss(raw.evidence_in_text), ref: String(beat) })
        continue
      }
      beatsSeen.add(beat)
    }
    const beatsDelivered = (plan?.beats ?? []).map((_beat, index) => beatsSeen.has(index + 1))
    report.beats.delivered = beatsDelivered.filter(Boolean).length
    report.beats.missed = beatsDelivered.length - report.beats.delivered

    // The writes. Cards first (through the canvas), then the sidecar, the journals, the chapter, the queue.
    const notes = new Map<string, CardNote>()
    const written = new Map<string, CardWrite>()
    const newCards: { cardId: string; role: EntryRole; text: string }[] = []
    const batchCardIds = new Map<string, string>()
    let board = entries.board
    for (const [index, write] of cardWrites.entries()) {
      const category = categoryOf(board, write.role, write.sort)
      const mutation = category === undefined
        ? undefined
        : await canvas.proposeCard({ canvasId: id, kind: category, text: '', fields: write.fields, source, comment: write.comment, live: true }, session)
      if (mutation === undefined || !mutation.ok) {
        dropped.push({ kind: write.role, reason: 'card-refused', ref: write.ref })
        continue
      }
      board = mutation.board
      const cardId = board.cards[board.cards.length - 1]!.id
      batchCardIds.set(`batch:${index}`, cardId)
      notes.set(cardId, write.note)
      written.set(cardId, { source: 'model', chapter: chapter.n, ...(write.note.evidenceInText === undefined ? {} : { evidence: write.note.evidenceInText }) })
      if (write.role === 'character') {
        newCharacterIds.set(write.ref, cardId)
        roster.add(cardId)
      }
      if (write.role === 'world') settings.push(cardId)
      newCards.push({ cardId, role: write.role, text: String(write.fields['name'] ?? write.fields[MAIN_FIELD[write.role]]) })
    }
    // Experiences + current states: roster-checked, evidence-gated, high lands / medium-low pends.
    // They run after the card writes so a character this import landed is already on the roster.
    const experienceLines: Record<string, unknown>[] = []
    const stateUpdates = new Map<string, CurrentState>()
    for (const raw of payload.experiences ?? []) {
      const entry = cleanText(raw.entry, 500)
      if (raw.character_id === undefined || entry === undefined) continue
      const characterId = asCharacter(raw.character_id)
      if (characterId === undefined || !roster.has(characterId)) {
        dropped.push({ kind: 'experience', reason: 'character-not-in-roster', ref: String(raw.character_id) })
        continue
      }
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'experience', reason: evidenceMiss(raw.evidence_in_text), ref: String(raw.character_id) })
        continue
      }
      // A low-confidence guess is left out; the rest records.
      if (confidenceOf(raw.confidence) === 'low') continue
      experienceLines.push({ characterId, chapter: chapter.n, entry, createdAt: now })
    }
    for (const raw of payload.current_states ?? []) {
      const characterId = asCharacter(raw.character_id)
      if (characterId === undefined || !roster.has(characterId) || raw.confidence !== 'high') continue
      const where = cleanText(raw.where, 200)
      const state = cleanText(raw.state, 200)
      const concern = cleanText(raw.concern, 200)
      stateUpdates.set(characterId, {
        ...(where === undefined ? {} : { where }),
        ...(state === undefined ? {} : { state }),
        ...(concern === undefined ? {} : { concern }),
      })
    }

    // 信息差: a planned gap the text closed (evidence-gated) waits for the person — adopting it rewrites 知道/不知道.
    const gapsSeen = new Set<number>()
    for (const raw of payload.info_gaps_closed ?? []) {
      const index = cleanNumber(raw.gap)
      const gap = index === undefined || !Number.isInteger(index) ? undefined : plan?.infoGaps?.[index - 1]
      if (gap === undefined || gapsSeen.has(index!)) continue
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'info-gap', reason: evidenceMiss(raw.evidence_in_text), ref: String(index) })
        continue
      }
      const characterId = asCharacter(gap.who)
      if (characterId === undefined || !roster.has(characterId)) {
        dropped.push({ kind: 'info-gap', reason: 'character-not-in-roster', ref: gap.who })
        continue
      }
      gapsSeen.add(index!)
      pend({
        kind: 'info-gap', chapter: chapter.n, reason: `${entries.characters.find(view => view.cardId === characterId)?.name ?? gap.who} 得知「${gap.fact}」`,
        payload: { characterId, fact: gap.fact },
        evidenceInText: evidence!,
      })
    }

    // Relations. Points land in the journal at once (evidence-gated, one row per pair);
    // a milestone, a rift, a repair or a new type waits for the person.
    const relationLines: Record<string, unknown>[] = []
    const relationOf = new Map(entries.relations.filter(view => view.cardStatus === 'kept').map(view => [view.cardId, view]))
    const asRelation = (token: unknown): RelationView | undefined => {
      const handle = this.resolveCard(entries, token, 'relation')
      return handle?.role === 'relation' ? relationOf.get(handle.cardId) : undefined
    }
    const scored = new Set<string>()
    for (const raw of payload.relation_points ?? []) {
      const view = asRelation(raw.relation_id)
      if (view === undefined) {
        dropped.push({ kind: 'relation', reason: 'id-not-in-ledger', ref: String(raw.relation_id) })
        continue
      }
      const delta = Math.max(-MAX_RELATION_DELTA, Math.min(MAX_RELATION_DELTA, Math.round(Number(raw.delta))))
      if (!Number.isFinite(delta) || delta === 0 || scored.has(view.cardId)) continue
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'relation', reason: evidenceMiss(raw.evidence_in_text), ref: view.ref })
        continue
      }
      scored.add(view.cardId)
      relationLines.push({ relationId: view.cardId, chapter: chapter.n, kind: 'points', delta, evidence: evidence!, createdAt: now })
    }
    const relationPended = new Set<string>()
    const pendRelation = (view: RelationView, event: RelationEvent, reason: string, evidence: string, toType?: RelationType): void => {
      const key = `${view.cardId}:${event}`
      if (relationPended.has(key)) return
      relationPended.add(key)
      const move = relationMove(view, event, toType, [])
      pend({
        kind: 'relation', chapter: chapter.n, reason, evidenceInText: evidence,
        payload: { relationId: view.cardId, event, ...(move === undefined ? {} : { stage: move.stage }), ...(toType === undefined ? {} : { toType }) },
      })
    }
    for (const raw of payload.relation_milestones ?? []) {
      const view = asRelation(raw.relation_id)
      if (view === undefined) {
        dropped.push({ kind: 'relation', reason: 'id-not-in-ledger', ref: String(raw.relation_id) })
        continue
      }
      // Only a pair the brief offered as 可升 can level up: the bar is the code's, not the model's.
      const next = view.ready ? nextMilestoneOf(view) : undefined
      if (next === undefined) {
        dropped.push({ kind: 'relation', reason: 'stage-mismatch', ref: view.ref })
        continue
      }
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'relation', reason: evidenceMiss(raw.evidence_in_text), ref: view.ref })
        continue
      }
      pendRelation(view, 'up', `关系升级：${view.name} ${view.stage} → ${next.stage}`, evidence!)
    }
    // Rifts first, so a type change in the same chapter (同盟 → 裂痕 → 对手) sees the rift it needs.
    const CHANGE_EVENT: Readonly<Record<string, RelationEvent>> = { 裂痕: 'crack', 决裂: 'break', 修复: 'fix', 转类型: 'type' }
    const changes = (payload.relation_changes ?? [])
      .map(raw => ({ raw, event: CHANGE_EVENT[cleanText(raw.change, 10) ?? ''] }))
      .sort((a, b) => Number(a.event === 'type') - Number(b.event === 'type'))
    const riftAfter = new Map<string, '裂痕' | '决裂'>()
    for (const { raw, event } of changes) {
      const view = asRelation(raw.relation_id)
      if (view === undefined || event === undefined) {
        dropped.push({ kind: 'relation', reason: 'id-not-in-ledger', ref: String(raw.relation_id) })
        continue
      }
      const toType = relationTypeOf(cleanText(raw.to_type, 10))
      const rift = riftAfter.get(view.cardId) ?? view.rift
      if (relationMove({ type: view.type, ...(view.level === undefined ? {} : { level: view.level }), ...(rift === undefined ? {} : { rift }) }, event, toType, []) === undefined) {
        dropped.push({ kind: 'relation', reason: 'stage-mismatch', ref: view.ref })
        continue
      }
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'relation', reason: evidenceMiss(raw.evidence_in_text), ref: view.ref })
        continue
      }
      if (event === 'crack' || event === 'break') riftAfter.set(view.cardId, event === 'crack' ? '裂痕' : '决裂')
      const reason = event === 'crack' ? `关系裂痕：${view.name}`
        : event === 'break' ? `关系决裂：${view.name}`
          : event === 'fix' ? `关系修复：${view.name}`
            : `关系转为「${toType}」：${view.name}`
      pendRelation(view, event, reason, evidence!, event === 'type' ? toType : undefined)
    }
    // New pairs land as live cards at the first level, like new characters (gate 3).
    const pairsSeen: string[][] = entries.relations.filter(view => view.cardStatus !== 'archived').map(view => [...view.pair])
    for (const raw of payload.new_relations ?? []) {
      const a = asCharacter(raw.a)
      const b = asCharacter(raw.b)
      const type = relationTypeOf(cleanText(raw.type, 10))
      const label = `${cleanText(raw.a, 40) ?? '?'} × ${cleanText(raw.b, 40) ?? '?'}`
      if (a === undefined || b === undefined || a === b || !roster.has(a) || !roster.has(b)) {
        dropped.push({ kind: 'new-relation', reason: 'character-not-in-roster', ref: label })
        continue
      }
      if (type === undefined) continue
      if (pairsSeen.some(pair => samePair(pair, [a, b]))) {
        dropped.push({ kind: 'new-relation', reason: 'duplicate', ref: label })
        continue
      }
      const evidence = cleanText(raw.evidence_in_text, EVIDENCE_MAX)
      if (!evidenceInBody(body, evidence)) {
        dropped.push({ kind: 'new-relation', reason: evidenceMiss(raw.evidence_in_text), ref: label })
        continue
      }
      pairsSeen.push([a, b])
      const nameOf = (cardId: string): string => entries.characters.find(view => view.cardId === cardId)?.name
        ?? [...newCharacterIds].find(([, id]) => id === cardId)?.[0] ?? cardId
      const name = `${nameOf(a)} × ${nameOf(b)}`
      const stage = stageNameOf(type, 1)
      const nowLine = cleanText(raw.now, 200)
      const category = categoryOf(board, 'relation')
      const mutation = category === undefined ? undefined : await canvas.proposeCard({
        canvasId: id, kind: category, text: '', source, comment: `第${chapter.n}章：「${evidence}」`, live: true,
        fields: { name, pair: [a, b], type, stage, ...(nowLine === undefined ? {} : { now: nowLine }) },
      }, session)
      if (mutation === undefined || !mutation.ok) {
        dropped.push({ kind: 'relation', reason: 'card-refused', ref: name })
        continue
      }
      board = mutation.board
      const cardId = board.cards[board.cards.length - 1]!.id
      notes.set(cardId, { evidenceInText: evidence! })
      written.set(cardId, { source: 'model', chapter: chapter.n })
      newCards.push({ cardId, role: 'relation', text: name })
      relationLines.push(stageLine({ relationId: cardId, chapter: chapter.n, event: 'start', stage, level: 1, evidence: evidence! }))
    }

    for (const [foreshadowId, mark] of touch) {
      const card = board.cards.find(candidate => candidate.id === foreshadowId)
      if (card === undefined) continue
      // The card's 状态 mirrors the derived state, so the board face reads what the ledger reads.
      const status = laterForeshadowState(foreshadowOf.get(foreshadowId)?.state ?? '已埋', MENTION_TO_STATE[mark.kind])
      const fields: Record<string, NovelFieldValue> = { ...card.fields, status }
      if (mark.kind === 'planted' && cleanNumber(card.fields?.['plantedAt']) === undefined) fields['plantedAt'] = chapter.n
      if (mark.kind === 'resolved' && mark.answer !== undefined) fields['answer'] = mark.answer
      const mutation = await canvas.patchCard({ canvasId: id, cardId: foreshadowId, fields }, session)
      if (!mutation.ok) return { ok: false, error: canvasErrorOf(mutation.error), ...empty, dropped }
      board = mutation.board
    }
    for (const [characterId, currentState] of stateUpdates) {
      notes.set(characterId, { currentState })
      if (!written.has(characterId)) written.set(characterId, { source: 'model', fields: ['now'], chapter: chapter.n })
    }
    const annotated = await this.ensureRefs(id, session, board, notes, written)
    if (!annotated.ok) return { ok: false, error: annotated.error ?? 'io', ...empty, dropped }
    const refs = annotated.annotations?.refs ?? {}
    const landed = newCards.map(card => refs[card.cardId] === undefined ? card : { ...card, ref: refOf(card.role, refs[card.cardId]!) })
    // Chapter-scoped replace: a re-对账 supersedes everything the chapter's
    // last one filed — its mentions, experiences, relation points and the
    // items still waiting (decided items and the cards stay).
    const thisChapter = (record: Record<string, unknown>): boolean => record['chapter'] === chapter.n
    const appendedMentions = await this.appendJsonl(await this.fileTarget(id, WORK_FILES.mentions), session, journalLines, thisChapter)
    if (!appendedMentions.ok) return { ok: false, error: appendedMentions.error ?? 'io', ...empty, dropped }
    const appendedExperiences = await this.appendJsonl(await this.fileTarget(id, WORK_FILES.experiences), session, experienceLines, thisChapter)
    if (!appendedExperiences.ok) return { ok: false, error: appendedExperiences.error ?? 'io', ...empty, dropped }
    const appendedRelations = await this.appendJsonl(
      await this.fileTarget(id, WORK_FILES.relations), session, relationLines,
      record => thisChapter(record) && record['kind'] === 'points',
    )
    if (!appendedRelations.ok) return { ok: false, error: appendedRelations.error ?? 'io', ...empty, dropped }
    const recap = cleanText(payload.recap, 500)
    const chapterWritten = await this.mutateJson(
      await this.fileTarget(id, WORK_FILES.chapters), session,
      raw => normalizeChapterTable(raw),
      undefined,
      (table, timestamp) => {
        const row = table.chapters.find(candidate => candidate.n === chapter.n)
        if (row === undefined) return 'missing'
        const mutable = row as { -readonly [K in keyof ChapterRecord]: ChapterRecord[K] }
        // A reconciled chapter is 已抽取 again, 审过 included: the person re-reviews what changed.
        mutable.phase = 'extracted'
        if (plan !== undefined) mutable.delivery = { beats: beatsDelivered, ops: opsDelivered }
        if (chapter.byUser === true) {
          // A 用户原稿 carries no plan (one written before the refusal existed goes now).
          delete mutable.plan
          delete mutable.planConfirmedAt
          delete mutable.delivery
        }
        if (recap !== undefined) mutable.recap = recap
        mutable.wordCount = body.replace(/\s+/g, '').length
        mutable.bodyHash = bodyFingerprint(body)!
        delete mutable.editedAfterExtract
        mutable.extractedAt = now
        if (landed.length > 0) mutable.newCards = landed.map(card => card.cardId)
        else delete mutable.newCards
        if (settings.length > 0) mutable.settings = settings
        else delete mutable.settings
        mutable.updatedAt = timestamp
        return table
      },
    )
    if (!chapterWritten.ok) return { ok: false, error: chapterWritten.error, ...empty, dropped }
    const memory = await this.importMemory(id, chapter.n, payload, body, entries, newCharacterIds, dropped, session)

    // What used to wait in 待审 is applied now, through the doors an accept
    // took; an earlier 对账's undecided items for this chapter are superseded.
    const applied: { kind: PendingKind; line: string }[] = []
    const stale = (await this.readPendingItems(id)).some(item => item.status === 'pending' && item.chapter === chapter.n)
    if (stale) {
      const cleared = await this.mutateJson(
        await this.fileTarget(id, WORK_FILES.pending), session,
        raw => normalizePendingTable(raw),
        undefined,
        (table, timestamp) => {
          for (const row of table.items) {
            if (row.status !== 'pending' || row.chapter !== chapter.n) continue
            const mutable = row as { -readonly [K in keyof PendingItem]: PendingItem[K] }
            mutable.status = 'discarded'
            mutable.resolvedAt = timestamp
          }
          return table
        },
      )
      if (!cleared.ok) return { ok: false, error: cleared.error, ...empty, dropped }
    }
    for (const item of toPending.filter(item => item.kind !== 'duplicate')) {
      const failed = await this.materializePending(id, { ...item, id: 'auto', status: 'pending', createdAt: now }, session, 'model')
      if (failed === undefined) applied.push({ kind: item.kind, line: item.reason })
      else dropped.push({ kind: item.kind, reason: 'apply-failed', ref: item.reason.slice(0, 40) })
    }
    const resolveBatchCard = (cardId: string): string | undefined => batchCardIds.get(cardId) ?? (cardId.startsWith('batch:') ? undefined : cardId)
    const duplicates = toPending.filter(item => item.kind === 'duplicate').map(item => {
      const { cardId, candidateIds, candidateNames, ...payload } = item.payload
      const candidates = (candidateIds ?? []).flatMap((candidateId, index) => {
        const resolved = resolveBatchCard(candidateId)
        return resolved === undefined ? [] : [{ cardId: resolved, name: candidateNames?.[index] ?? resolved }]
      })
      const target = (cardId === undefined ? undefined : resolveBatchCard(cardId)) ?? candidates[0]?.cardId
      return {
        ...item,
        payload: {
          ...payload, ...(target === undefined ? {} : { cardId: target }),
          ...(candidates.length === 0 ? {} : { candidateIds: candidates.map(candidate => candidate.cardId), candidateNames: candidates.map(candidate => candidate.name) }),
        },
      }
    })
    if (duplicates.length > 0) {
      const saved = await this.mutateJson(
        await this.fileTarget(id, WORK_FILES.pending), session,
        raw => normalizePendingTable(raw), (): PendingTable => ({ version: 1, items: [] }),
        (table, timestamp) => {
          let next = Math.max(0, ...table.items.map(item => Number(/^p(\d+)$/.exec(item.id)?.[1] ?? 0))) + 1
          const items = duplicates.map(item => ({ ...item, id: `p${next++}`, status: 'pending' as const, createdAt: timestamp }))
          return { version: 1 as const, items: [...table.items, ...items] }
        },
      )
      if (!saved.ok) return { ok: false, error: saved.error, ...empty, dropped }
    }
    return { ok: true, settled: true, linked: settings.length - newCards.filter(card => card.role === 'world').length, ...report, pending: duplicates.length, dropped, applied, planMisses, newCards: landed, memory }
  }

  /* -------------------------------------------------------------- pending */

  /** Read the pending queue. */
  private async readPendingItems(workId: string): Promise<PendingItem[]> {
    const read = await this.readJson(await this.fileTarget(workId, WORK_FILES.pending), raw => normalizePendingTable(raw))
    return typeof read === 'object' ? read.data.items : []
  }

  /** List the pending queue (unresolved only, unless asked for history). */
  async listPending(request: { readonly workId: string; readonly includeResolved?: boolean }): Promise<PendingItem[]> {
    this.assertAlive('listPending')
    const id = normalizeWorkId(request.workId)
    if (id === undefined) return []
    const items = await this.readPendingItems(id)
    const deleted = await this.deletedChapterNumbers(id)
    return items.filter(item => (request.includeResolved === true || item.status === 'pending') && (item.chapter === undefined || !deleted.has(item.chapter)) )
  }

  /**
   * The person's answer to one pending item. accept materializes the payload
   * (a mention journal line plus its card's status, an experience line —
   * plan-missed has nothing to materialize: the answer IS the resolution);
   * discard just settles the item, except a duplicate, whose discard confirms
   * a separate card. Settled items stay in the table (the queue is a snapshot).
   * @param request - work id, item id, the action, and optionally the duplicate's chosen merge target.
   * @param session - the session that owns the gesture, when one carried it; supplies the fence.
   * @returns the receipt, or the failure code.
   */
  async decidePending(
    request: { readonly workId: string; readonly id: string; readonly action: 'accept' | 'discard'; readonly cardId?: string },
    session: Session | undefined,
  ): Promise<{ readonly ok: boolean; readonly error?: NovelError }> {
    this.assertAlive('decidePending')
    const workId = normalizeWorkId(request.workId)
    if (workId === undefined) return { ok: false, error: 'invalid-name' }
    const items = await this.readPendingItems(workId)
    const item = items.find(candidate => candidate.id === request.id)
    if (item === undefined) return { ok: false, error: 'missing' }
    if (item.status !== 'pending') return { ok: false, error: 'invalid-name' }
    if (request.cardId !== undefined && (item.kind !== 'duplicate' || !(item.payload.candidateIds ?? []).includes(request.cardId))) return { ok: false, error: 'invalid-name' }
    const chosen = request.cardId === undefined ? item : { ...item, payload: { ...item.payload, cardId: request.cardId } }
    if (request.action === 'accept' || item.kind === 'duplicate') {
      const applied = request.action === 'discard'
        ? await this.createSeparateSetting(workId, chosen, session)
        : await this.materializePending(workId, chosen, session)
      if (applied !== undefined) return { ok: false, error: applied }
    }
    const settled = await this.mutateJson(
      await this.fileTarget(workId, WORK_FILES.pending), session,
      raw => normalizePendingTable(raw),
      undefined,
      (table, now) => {
        const row = table.items.find(candidate => candidate.id === request.id)
        if (row === undefined) return 'missing'
        const mutable = row as { -readonly [K in keyof PendingItem]: PendingItem[K] }
        mutable.status = request.action === 'accept' ? 'accepted' : 'discarded'
        mutable.resolvedAt = now
        return table
      },
    )
    return settled.ok ? { ok: true } : { ok: false, error: settled.error }
  }

  /** Create the separate setting a person confirmed on a suspected-duplicate row. */
  private async createSeparateSetting(workId: string, item: PendingItem, session: Session | undefined): Promise<NovelError | undefined> {
    const canvas = this.canvas
    const entries = await this.readEntries(workId)
    const { name, content, worldKind } = item.payload
    if (canvas === undefined || entries === undefined || item.chapter === undefined || name === undefined || content === undefined) return 'invalid-name'
    if (namesake(entries, 'world', name) !== undefined) return 'duplicate'
    const shelves = entries.board.categories.some(category => (SETTING_SORT_KEYS as string[]).includes(category.role ?? ''))
    const fields: Record<string, NovelFieldValue> = { name, rule: content }
    if (worldKind !== undefined && WORLD_KINDS.includes(worldKind) && !shelves) fields['kind'] = worldKind
    const category = categoryOf(entries.board, 'world', settingSortOf(worldKind))
    if (category === undefined) return 'invalid-name'
    const mutation = await canvas.proposeCard({
      canvasId: workId, kind: category, text: '', fields, live: true,
      comment: `第${item.chapter}章确认另建：「${item.evidenceInText ?? ''}」`,
    }, session)
    if (!mutation.ok) return canvasErrorOf(mutation.error)
    const cardId = mutation.board.cards[mutation.board.cards.length - 1]!.id
    const logged = await this.ensureRefs(workId, session, mutation.board,
      new Map([[cardId, { ...(item.evidenceInText === undefined ? {} : { evidenceInText: item.evidenceInText }) }]]),
      new Map([[cardId, { source: 'accept', chapter: item.chapter, fields: ['name', 'rule'] }]]))
    return logged.ok ? undefined : logged.error ?? 'io'
  }

  /**
   * Materialize one pending item — the person's accept of an item left from
   * before, or the 对账 applying its own finding (`source: 'model'`, the
   * card history's author); undefined on success, the failure code otherwise.
   */
  private async materializePending(workId: string, item: PendingItem, session: Session | undefined, source: HistorySource = 'accept'): Promise<NovelError | undefined> {
    const now = new Date().toISOString()
    // Every journal line belongs to the chapter its finding came from; an item without one cannot land.
    const chapter = item.chapter
    if (item.kind === 'mention') {
      const canvas = this.canvas
      const foreshadowId = item.payload.foreshadowId
      const kind = item.payload.kind
      if (chapter === undefined || foreshadowId === undefined || (kind !== 'planted' && kind !== 'advanced' && kind !== 'hinted' && kind !== 'resolved')) return 'invalid-name'
      const entries = await this.readEntries(workId)
      const card = entries?.board.cards.find(candidate => candidate.id === foreshadowId)
      const view = entries?.foreshadows.find(candidate => candidate.cardId === foreshadowId)
      if (canvas === undefined || card === undefined) return 'missing'
      const appended = await this.appendJsonl(await this.fileTarget(workId, WORK_FILES.mentions), session, [{
        foreshadowId,
        chapter,
        kind,
        planned: false,
        ...(item.payload.note === undefined ? {} : { note: item.payload.note }),
        createdAt: now,
      }])
      if (!appended.ok) return appended.error
      const fields: Record<string, NovelFieldValue> = { ...card.fields, status: laterForeshadowState(view?.state ?? '已埋', MENTION_TO_STATE[kind]) }
      if (kind === 'planted' && cleanNumber(card.fields?.['plantedAt']) === undefined) fields['plantedAt'] = chapter
      if (kind === 'resolved' && item.payload.answer !== undefined) fields['answer'] = item.payload.answer
      const mutation = await canvas.patchCard({ canvasId: workId, cardId: foreshadowId, fields }, session)
      return mutation.ok ? undefined : canvasErrorOf(mutation.error)
    }
    if (item.kind === 'experience') {
      const { characterId, entry } = item.payload
      if (chapter === undefined || characterId === undefined || entry === undefined) return 'invalid-name'
      const appended = await this.appendJsonl(await this.fileTarget(workId, WORK_FILES.experiences), session, [{
        characterId,
        chapter,
        entry,
        createdAt: now,
      }])
      return appended.ok ? undefined : appended.error
    }
    if (item.kind === 'info-gap') {
      const canvas = this.canvas
      const { characterId, fact } = item.payload
      if (chapter === undefined || characterId === undefined || fact === undefined) return 'invalid-name'
      const card = (await this.readEntries(workId))?.board.cards.find(candidate => candidate.id === characterId)
      if (canvas === undefined || card === undefined) return 'missing'
      const mutation = await canvas.patchCard({ canvasId: workId, cardId: characterId, fields: learnFact(card.fields ?? {}, fact, chapter) }, session)
      if (!mutation.ok) return canvasErrorOf(mutation.error)
      const adopted: CardWrite = { source, fields: ['knows', 'unaware'], chapter, ...(item.evidenceInText === undefined ? {} : { evidence: item.evidenceInText }) }
      const logged = await this.ensureRefs(workId, session, mutation.board, new Map(), new Map([[characterId, adopted]]))
      return logged.ok ? undefined : logged.error ?? 'io'
    }
    if (item.kind === 'relation') {
      const canvas = this.canvas
      const { relationId } = item.payload
      const event = relationEventOf(item.payload.event)
      if (chapter === undefined || relationId === undefined || event === undefined) return 'invalid-name'
      const entries = await this.readEntries(workId)
      const view = entries?.relations.find(candidate => candidate.cardId === relationId)
      const card = entries?.board.cards.find(candidate => candidate.id === relationId)
      if (canvas === undefined || view === undefined || card === undefined) return 'missing'
      // The move is re-derived from the card as it stands now: the person may have changed it since.
      const toType = relationTypeOf(item.payload.toType)
      const move = relationMove(view, event, toType, await this.listRelationJournal({ workId, relationId }))
      if (move === undefined) return 'invalid-name'
      const mutation = await canvas.patchCard({ canvasId: workId, cardId: relationId, fields: { ...card.fields, type: move.type, stage: move.stage } }, session)
      if (!mutation.ok) return canvasErrorOf(mutation.error)
      const logged = await this.ensureRefs(workId, session, mutation.board, new Map(), new Map([[relationId, { source, chapter }]]))
      if (!logged.ok) return logged.error ?? 'io'
      const appended = await this.appendJsonl(await this.fileTarget(workId, WORK_FILES.relations), session, [stageLine({
        relationId, chapter, event, stage: move.stage,
        ...(move.level === undefined ? {} : { level: move.level }),
        ...(event === 'type' ? { fromType: view.type, toType: move.type } : {}),
        ...(item.evidenceInText === undefined ? {} : { evidence: item.evidenceInText }),
      })])
      return appended.ok ? undefined : appended.error
    }
    if (item.kind === 'setting' || item.kind === 'duplicate') {
      // An accepted duplicate merges here too: the chapter's line joins the
      // existing card, never replacing what the card already said.
      // (marked with the chapter), never replacing what the card already said.
      const canvas = this.canvas
      const { cardId, content } = item.payload
      if (chapter === undefined || cardId === undefined || content === undefined) return 'invalid-name'
      const card = (await this.readEntries(workId))?.board.cards.find(candidate => candidate.id === cardId)
      if (canvas === undefined || card === undefined) return 'missing'
      const rule = typeof card.fields?.['rule'] === 'string' ? card.fields['rule'].trim() : ''
      const added = `（第${chapter}章）${content}`
      if (rule.includes(added)) return undefined
      const mutation = await canvas.patchCard({ canvasId: workId, cardId, fields: { ...card.fields, rule: rule === '' ? content : `${rule}\n${added}` } }, session)
      if (!mutation.ok) return canvasErrorOf(mutation.error)
      const adopted: CardWrite = { source, fields: ['rule'], chapter, ...(item.evidenceInText === undefined ? {} : { evidence: item.evidenceInText }) }
      const logged = await this.ensureRefs(workId, session, mutation.board, new Map(), new Map([[cardId, adopted]]))
      return logged.ok ? undefined : logged.error ?? 'io'
    }
    // plan-missed: the person's answer is the resolution — nothing materializes.
    return undefined
  }
}

/**
 * A character card's fields once they learn a fact in chapter n: the fact
 * joins 知道 as `fact（第n章得知）`, and the 不知道 lines it answers (the
 * same line, or one either contains) leave.
 */
export function learnFact(fields: Readonly<Record<string, NovelFieldValue>>, fact: string, chapter: number): Record<string, NovelFieldValue> {
  const lines = (key: string): string[] => linesOf(fields[key])
  const answered = (line: string): boolean => line === fact || line.includes(fact) || fact.includes(line)
  const knows = [...lines('knows').filter(line => !line.startsWith(fact)), `${fact}（第${chapter}章得知）`]
  const unaware = lines('unaware').filter(line => !answered(line))
  const out: Record<string, NovelFieldValue> = { ...fields, knows: knows.join('\n') }
  if (unaware.length > 0) out['unaware'] = unaware.join('\n')
  else delete out['unaware']
  return out
}

/** The last ~200 characters of a manuscript (the write brief's 上一章末段). */
export function tailOf(body: string, max = 200): string | undefined {
  const trimmed = body.trim()
  if (trimmed === '') return undefined
  return trimmed.length <= max ? trimmed : `……${trimmed.slice(-max)}`
}

/** One relation-journal stage line, stamped now. */
/**
 * The relation journal lines for the person's own edit of a relation card
 * (the snapshot against the card now): a new card starts, a new type is a
 * `type` move, any other stage a `set` — each restarts the bar.
 */
function relationEditLines(relationId: string, before: Readonly<Record<string, string>> | undefined, after: Readonly<Record<string, string>>, chapter: number): Record<string, unknown>[] {
  const type = relationTypeOf(after['type'])
  if (type === undefined || after['stage'] === undefined) return []
  const read = readRelationStage(type, after['stage'])
  if (read.level === undefined && read.rift === undefined) return []
  const stage = read.rift ?? stageNameOf(type, read.level!)
  const level = read.level === undefined ? {} : { level: read.level }
  if (before === undefined) return [stageLine({ relationId, chapter, event: 'start', stage, ...level })]
  const fromType = relationTypeOf(before['type'])
  if (fromType !== undefined && fromType !== type) return [stageLine({ relationId, chapter, event: 'type', stage, ...level, fromType, toType: type })]
  return before['stage'] === after['stage'] ? [] : [stageLine({ relationId, chapter, event: 'set', stage, ...level })]
}

function stageLine(line: {
  readonly relationId: string; readonly chapter: number; readonly event: RelationEvent; readonly stage: string
  readonly level?: number; readonly fromType?: RelationType; readonly toType?: RelationType; readonly evidence?: string
}): Record<string, unknown> {
  return { ...line, kind: 'stage', createdAt: new Date().toISOString() }
}

/** Whether two pairs name the same two characters, in either order. */
function samePair(a: readonly string[], b: readonly string[]): boolean {
  return a.length === 2 && b.length === 2 && a.includes(b[0]!) && a.includes(b[1]!)
}

/**
 * The pair a relation's name spells (`老周 × 小满`, `老周&小满`, `老周、小满`):
 * the two character ids whose names the halves are, or fewer when a half
 * names no character.
 */
export function pairFromName(characters: readonly Pick<CharacterView, 'cardId' | 'name'>[], name: string | undefined): string[] {
  if (name === undefined) return []
  const ids = name.split(/\s*[×xX＆&/／、]\s*/)
    .map(half => (characters.find(view => view.name === half.trim()) ?? characters.find(view => bareName(view.name) !== undefined && bareName(view.name) === bareName(half)))?.cardId)
    .filter((id): id is string => id !== undefined)
  return [...new Set(ids)]
}

/** The category id holding a role's cards on this board, or undefined. */
function categoryOf(board: NovelBoardView, role: EntryRole, sort?: SettingSort): string | undefined {
  if (role === 'world') {
    // A setting goes on its shelf; a board from before novel@5 that has not
    // caught up yet has only the old 世界 category.
    return board.categories.find(category => category.role === (sort ?? 'system'))?.id
      ?? board.categories.find(category => category.role === 'world')?.id
  }
  return board.categories.find(category => category.role === role)?.id
}

/** Every card in one of the four role categories, by id → role. */
function rolesOn(board: NovelBoardView): Map<string, EntryRole> {
  const roleOfCategory = new Map<string, EntryRole>()
  for (const category of board.categories) {
    const role = ENTRY_ROLES.find(candidate => candidate === category.role)
      ?? ((SETTING_SORT_KEYS as string[]).includes(category.role ?? '') ? 'world' : undefined)
    if (role !== undefined) roleOfCategory.set(category.id, role)
  }
  const out = new Map<string, EntryRole>()
  for (const card of board.cards) {
    const role = roleOfCategory.get(card.kind)
    if (role !== undefined) out.set(card.id, role)
  }
  return out
}

/** The shelf each setting card sits on: its category's role, or (the old 世界 category) its 类型. */
function sortsOn(board: NovelBoardView): Map<string, SettingSort> {
  const sortOfCategory = new Map<string, SettingSort>()
  for (const category of board.categories) {
    const sort = SETTING_SORT_KEYS.find(key => key === category.role)
    if (sort !== undefined) sortOfCategory.set(category.id, sort)
  }
  const out = new Map<string, SettingSort>()
  for (const card of board.cards) {
    const sort = sortOfCategory.get(card.kind)
    if (sort !== undefined) out.set(card.id, sort)
  }
  return out
}

/** The link fields a card may carry: where a setting sits, a faction's base, a character's faction and haunt. */
const LINK_FIELDS = ['parent', 'base', 'faction', 'home'] as const

/** A card's link field as card ids. */
function linksOf(card: NovelCardView, key: string): readonly string[] {
  const value = card.fields?.[key]
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

/** Live foreshadows, longest-slept first (an unknown sleep sorts as just touched). */
function sortBySleep(views: readonly ForeshadowView[]): ForeshadowView[] {
  return [...views].sort((a, b) => Number(b.starred) - Number(a.starred) || (b.slept ?? 0) - (a.slept ?? 0))
}

/**
 * How many reconciled chapters come after one chapter in reading order (seq,
 * not n — an inserted chapter sits where it reads). Only reconciled chapters
 * count: mentions are recorded by the 对账, so a chapter still being planned
 * or written cannot have touched anything yet and must not age the ledger.
 * A base chapter the table does not hold (a hand-typed 埋于) places by its
 * number.
 * @param chapters - the chapter index.
 * @returns the counter for one base chapter number.
 */
export function sleepCounter(chapters: readonly ChapterRecord[]): (base: number) => number {
  const reconciled = chapters.filter(chapter => chapter.phase === 'extracted' || chapter.phase === 'reviewed')
  return base => {
    const at = chapters.find(chapter => chapter.n === base)?.seq ?? base
    return reconciled.filter(chapter => chapter.seq > at).length
  }
}

/**
 * Build the role views off one board read (pure: the store reads, this
 * derives).
 * @param board - the novel board.
 * @param annotations - the sidecar.
 * @param mentions - the mention journal.
 * @param chapters - the chapter index.
 * @param relationJournal - the relation journal.
 * @returns the work's entries.
 */
export function entriesOf(
  board: NovelBoardView,
  annotations: Annotations,
  mentions: readonly MentionEntry[],
  chapters: readonly ChapterRecord[],
  relationJournal: readonly RelationEntry[] = [],
): WorkEntries {
  const roleOf = rolesOn(board)
  const sortOf = sortsOn(board)
  const currentChapter = chapters.reduce((max, chapter) => Math.max(max, chapter.n), 0)
  const slept = sleepCounter(chapters)
  const lastActive = new Map<string, number>()
  const kindsOf = new Map<string, MentionEntry['kind'][]>()
  const touchedIn = new Map<string, Set<number>>()
  for (const mention of mentions) {
    const touched = touchedIn.get(mention.foreshadowId) ?? new Set<number>()
    touched.add(mention.chapter)
    touchedIn.set(mention.foreshadowId, touched)
    lastActive.set(mention.foreshadowId, Math.max(lastActive.get(mention.foreshadowId) ?? 0, mention.chapter))
    const kinds = kindsOf.get(mention.foreshadowId)
    if (kinds === undefined) kindsOf.set(mention.foreshadowId, [mention.kind])
    else kinds.push(mention.kind)
  }
  const rules: RuleView[] = []
  const foreshadows: ForeshadowView[] = []
  const characters: CharacterView[] = []
  const relationCards: { card: NovelCardView; ref: string }[] = []
  for (const card of board.cards) {
    const role = roleOf.get(card.id)
    if (role === undefined) continue
    const n = annotations.refs[card.id]
    const ref = n === undefined ? card.id : refOf(role, n)
    const note = annotations.notes[card.id]
    if (role === 'relation') {
      relationCards.push({ card, ref })
    } else if (role === 'world' || role === 'principle') {
      const body = mainTextOf(card, role)
      const name = role === 'world' ? fieldText(card, 'name', 80) : undefined
      const legacyKind = role === 'world' ? fieldText(card, 'kind', 10) : undefined
      const sort = role === 'world' ? sortOf.get(card.id) ?? sortOfWorldKind(legacyKind) : undefined
      // A card on its shelf says the shelf; an old 世界 card says its own 类型.
      const kind = sortOf.has(card.id) ? SETTING_SORTS[sort!] : legacyKind
      const text = name === undefined ? body : `${name}${kind === undefined ? '' : `（${kind}）`}：${body}`
      const parents = linksOf(card, 'parent')
      const base = linksOf(card, 'base')
      rules.push({
        cardId: card.id, ref, role, ...(name === undefined ? {} : { name }), text, status: card.status,
        ...(sort === undefined ? {} : { sort }),
        ...(parents.length === 0 ? {} : { parents }),
        ...(base.length === 0 ? {} : { base }),
      })
    } else if (role === 'foreshadow') {
      const plantedAt = cleanNumber(card.fields?.['plantedAt'])
      const active = lastActive.get(card.id)
      const answer = fieldText(card, 'answer', 500)
      const base = active ?? plantedAt
      const starred = note?.starred === true
      const reveal = parseReveal(card.fields?.['reveal'])
      const touched = [...(touchedIn.get(card.id) ?? [])].sort((a, b) => a - b)
      foreshadows.push({
        cardId: card.id,
        ref,
        question: mainTextOf(card, role),
        state: deriveForeshadowState(card.fields?.['status'], plantedAt, kindsOf.get(card.id) ?? []),
        cardStatus: card.status,
        ...(plantedAt === undefined ? {} : { plantedAt }),
        ...(answer === undefined ? {} : { answer }),
        starred,
        ...(active === undefined ? {} : { lastActiveChapter: active }),
        ...(base === undefined ? {} : { slept: slept(base) }),
        ...(reveal === undefined ? {} : { reveal }),
        ...(touched.length === 0 ? {} : { mentionChapters: touched }),
      })
    } else {
      const optional = (key: 'identity' | 'want' | 'lack' | 'wound' | 'ambition' | 'values' | 'appearance' | 'voice') => {
        const value = fieldText(card, key, 500)
        return value === undefined ? {} : { [key]: value }
      }
      characters.push({
        cardId: card.id,
        ref,
        name: mainTextOf(card, role),
        ...optional('identity'),
        ...optional('want'),
        ...optional('lack'),
        ...optional('wound'),
        ...optional('ambition'),
        ...optional('values'),
        ...optional('appearance'),
        ...optional('voice'),
        knows: linesOf(card.fields?.['knows']),
        unaware: linesOf(card.fields?.['unaware']),
        secrets: linesOf(card.fields?.['secrets']),
        relations: [],
        ...(note?.currentState === undefined ? {} : { currentState: note.currentState }),
        cardStatus: card.status,
      })
    }
  }
  // Relations read last: their pair names characters, and a character's 关系 is read off them.
  const living = characters.filter(view => view.cardStatus !== 'archived')
  const relations = relationCards.map(({ card, ref }): RelationView => {
    const type = relationTypeOf(card.fields?.['type']) ?? '其他'
    const name = mainTextOf(card, 'relation')
    const refs = Array.isArray(card.fields?.['pair']) ? card.fields['pair'].filter(id => roleOf.get(id) === 'character') : []
    const pair = refs.length > 0 ? [...new Set(refs)] : pairFromName(living, name)
    const written = fieldText(card, 'stage', 20)
    const read = written === undefined ? { level: 1 } : readRelationStage(type, written)
    const progress = relationProgress(relationJournal.filter(entry => entry.relationId === card.id))
    const now = fieldText(card, 'now', 200)
    return {
      cardId: card.id, ref, name, pair, type,
      stage: written ?? stageNameOf(type, 1),
      ...(read.level === undefined ? {} : { level: read.level }),
      ...(read.rift === undefined ? {} : { rift: read.rift }),
      ...(now === undefined ? {} : { now }),
      views: linesOf(card.fields?.['views']),
      progress,
      ready: read.level !== undefined && read.level < 4 && read.rift === undefined && progress >= PTS_PER_LEVEL,
      cardStatus: card.status,
    }
  })
  const withRelations = characters.map(view => {
    const lines = relations
      .filter(relation => relation.cardStatus !== 'archived' && relation.pair.length === 2 && relation.pair.includes(view.cardId))
      .map(relation => {
        const other = characters.find(candidate => candidate.cardId === relation.pair.find(id => id !== view.cardId))?.name ?? '?'
        return `${other} · ${relation.type} · ${relation.stage}${relation.now === undefined ? '' : ` — ${relation.now}`}`
      })
    return lines.length === 0 ? view : { ...view, relations: lines }
  })
  return { board, annotations, roleOf, rules, foreshadows, characters: withRelations, relations, currentChapter }
}

/** Tolerant readers for the JSON documents (the store's read gate). */
function normalizeChapterTable(raw: unknown): ChapterTable | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const rows = (raw as Record<string, unknown>)['chapters']
  if (!Array.isArray(rows)) return undefined
  return { version: 1, chapters: rows.map(normalizeChapter).filter((row): row is ChapterRecord => row !== undefined) }
}

function normalizePendingTable(raw: unknown): PendingTable | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const rows = (raw as Record<string, unknown>)['items']
  if (!Array.isArray(rows)) return undefined
  return { version: 1, items: rows.map(normalizePendingItem).filter((row): row is PendingItem => row !== undefined) }
}

/** Tolerant read of one experience journal line. */
function normalizeExperience(raw: unknown): ExperienceEntry | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  const characterId = cleanText(record['characterId'], 40)
  const chapter = typeof record['chapter'] === 'number' && Number.isFinite(record['chapter']) ? record['chapter'] : undefined
  const entry = cleanText(record['entry'], 500)
  if (characterId === undefined || chapter === undefined || entry === undefined) return undefined
  return {
    characterId,
    chapter,
    entry,
    createdAt: cleanText(record['createdAt'], 40) ?? '',
  }
}

/** Tolerant read of one mention journal line. */
function normalizeMention(raw: unknown): MentionEntry | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  const foreshadowId = cleanText(record['foreshadowId'], 40)
  const chapter = typeof record['chapter'] === 'number' && Number.isFinite(record['chapter']) ? record['chapter'] : undefined
  const kind = record['kind']
  if (foreshadowId === undefined || chapter === undefined
    || (kind !== 'planted' && kind !== 'advanced' && kind !== 'hinted' && kind !== 'resolved')) return undefined
  const note = cleanText(record['note'], 200)
  const evidence = cleanText(record['evidence'], 200)
  return {
    foreshadowId,
    chapter,
    kind,
    planned: record['planned'] === true,
    ...(note === undefined ? {} : { note }),
    ...(evidence === undefined ? {} : { evidence }),
    createdAt: cleanText(record['createdAt'], 40) ?? '',
  }
}

export default NovelService


/** The sheet fields' names, for a revision's summary line. */
const SHEET_FIELD_NAMES: Readonly<Record<string, string>> = {
  logline: '一句话主线', conflict: '核心冲突', protagonist: '主角', arc: '成长弧线', theme: '主题', tone: '类型与基调', ending: '结局方向', length: '篇幅',
}

/** One adopted proposal as a history line: which parts moved. */
export function outlineChangeSummary(proposal: OutlineProposal): string {
  const parts = [
    ...Object.keys(proposal.sheet ?? {}).map(key => SHEET_FIELD_NAMES[key] ?? key),
    ...(proposal.volumes === undefined ? [] : [`分卷（${proposal.volumes.length} 卷）`]),
    ...(proposal.sketches === undefined ? [] : [`细化第 ${proposal.sketches.map(row => row.n).join('、')} 章`]),
  ]
  return parts.length === 0 ? '（无改动）' : `改了${parts.join('、')}`
}

/**
 * Give a proposed volume list stable ids: a volume whose title matches an
 * adopted one keeps that id (or one given explicitly and known), the rest
 * take fresh ids after the highest in use.
 */
export function assignVolumeIds(proposed: readonly OutlineVolume[], adopted: readonly OutlineVolume[]): OutlineVolume[] {
  const known = new Set(adopted.map(volume => volume.id))
  let next = [...adopted, ...proposed].reduce((max, volume) => Math.max(max, Number(volume.id.slice(1)) || 0), 0)
  const used = new Set<string>()
  return proposed.map((volume) => {
    const byTitle = adopted.find(candidate => candidate.title === volume.title && !used.has(candidate.id))
    let id = volume.id !== '' && known.has(volume.id) && !used.has(volume.id) ? volume.id : byTitle?.id
    if (id === undefined) id = `v${++next}`
    used.add(id)
    return { ...volume, id }
  })
}

/**
 * A ref field's handles from one string: a JSON array, or names and refs
 * separated by commas, 、, slashes, × or spaces (the text-only card form
 * writes 「双方：c1，c2」).
 */
export function refTokensOf(value: unknown): unknown[] {
  if (typeof value !== 'string') return [value]
  const text = value.trim()
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (Array.isArray(parsed)) return parsed
    } catch {
      // not JSON: split it below
    }
  }
  return text.split(/\s*[,，、;；/／&＆×]\s*|\s+/).filter(part => part !== '')
}
