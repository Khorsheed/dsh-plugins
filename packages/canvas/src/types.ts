/**
 * Shared vocabulary of the inspiration canvas: the pad's on-disk layout, its
 * two item kinds, the tolerant index shape, and the canvas Remote's wire
 * payloads. Both faces import this module, so the layout is named exactly
 * once — the browser half builds no path of its own (the host resolves and
 * returns every absolute/relative spelling), which keeps platform separators
 * out of the client bundle.
 *
 * Runtime-agnostic on purpose: no `node:path`, no DOM. Every helper here is
 * pure and unit-tested.
 *
 * @module @khorsheed/dsh-canvas/types
 */
import {
  MAX_TYPE_BRIEF_LENGTH, normalizeDefinition, normalizeFieldValues, normalizeTypeHistory, normalizeTypeProposal,
  type FieldValue, type TypeDefinition, type TypeProposal, type TypeRevision,
} from './card-types.ts'

/** The pad directory created inside the workspace root (visible, Chinese). */
export const PAD_DIR_NAME = '灵感画布'

/** Sub-directory holding long-form articles. */
export const ARTICLE_DIR_NAME = '文章'

/** Sub-directory holding inspiration cards. */
export const CARD_DIR_NAME = '卡片'

/** Sidecar holding the display order and the archive set. */
export const INDEX_FILE_NAME = '.index.json'

/** Extension every item file carries. */
export const ITEM_EXTENSION = '.md'

/** The item kinds, in the order the new-item menu offers them. */
export const CANVAS_KINDS = ['article', 'card'] as const

/** One item kind. The directory it lives in IS the kind. */
export type CanvasKind = (typeof CANVAS_KINDS)[number]

/** Longest accepted item title, in code units — well under every filesystem limit. */
export const MAX_TITLE_LENGTH = 80

/** Whether a value is one of the two item kinds. */
export function isCanvasKind(value: unknown): value is CanvasKind {
  return value === 'article' || value === 'card'
}

/** The sub-directory an item kind lives in. */
export function kindDirectoryName(kind: CanvasKind): string {
  return kind === 'card' ? CARD_DIR_NAME : ARTICLE_DIR_NAME
}

/** The kind a sub-directory names, or undefined for a foreign directory. */
export function kindOfDirectoryName(directory: string): CanvasKind | undefined {
  if (directory === ARTICLE_DIR_NAME) return 'article'
  if (directory === CARD_DIR_NAME) return 'card'
  return undefined
}

/**
 * Tolerant index record: the display order and the archive set, exactly the
 * two facts the official workspace registry keeps for sessions (`workspaceIds`
 * order + `archivedSessionIds` set).
 */
export interface CanvasIndex {
  /** Pad-relative item names in display order. */
  readonly order: readonly string[]
  /** Pad-relative item names hidden from the list; the file is never touched. */
  readonly archivedIds: readonly string[]
}

/** The index used when none exists or it cannot be understood. */
export const EMPTY_INDEX: CanvasIndex = { order: [], archivedIds: [] }

/**
 * Read an untrusted JSON value into an index. Anything unrecognized degrades
 * to an empty list rather than throwing — a hand-edited or truncated sidecar
 * must never make the pad unopenable.
 * @param raw - parsed `.index.json` content (any shape).
 * @returns the normalized index.
 */
export function normalizeIndex(raw: unknown): CanvasIndex {
  if (typeof raw !== 'object' || raw === null) return EMPTY_INDEX
  const record = raw as { order?: unknown; archivedIds?: unknown }
  return {
    order: stringList(record.order),
    archivedIds: stringList(record.archivedIds),
  }
}

/** Deduplicated, entry-checked string list; a non-array reads as empty. */
function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length > 0) seen.add(entry)
  }
  return [...seen]
}

/** Characters no item title may carry (path separators, control codes). */
const ILLEGAL_TITLE = /[\\/:*?"<>|\u0000-\u001f\u007f]/g

/**
 * Turn operator input into a usable item title, or undefined when nothing
 * usable is left. A trailing `.md` is dropped (the extension is ours to add),
 * illegal characters become `-`, leading dots are stripped so an item can
 * never land a dotfile in the pad, and the result is capped.
 * @param raw - whatever the operator typed.
 * @returns the sanitized title, or undefined when it is empty.
 */
export function sanitizeItemTitle(raw: string): string | undefined {
  const withoutExtension = raw.trim().replace(/\.md$/i, '')
  const cleaned = withoutExtension
    .replace(ILLEGAL_TITLE, '-')
    .replace(/^\.+/, '')
    .trim()
  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') return undefined
  return cleaned.slice(0, MAX_TITLE_LENGTH)
}

/** The pad-relative name of one item (`<kindDir>/<title>.md`). */
export function itemNameOf(kind: CanvasKind, title: string): string {
  return `${kindDirectoryName(kind)}/${title}${ITEM_EXTENSION}`
}

/** The basename of a pad-relative name. */
function basenameOf(name: string): string {
  const slash = name.lastIndexOf('/')
  return slash < 0 ? name : name.slice(slash + 1)
}

/**
 * The kind a pad-relative item name belongs to, or undefined when the name is
 * not one of ours (foreign directory, missing extension, traversal attempt).
 * @param name - pad-relative name, e.g. `文章/第一章 雨夜.md`.
 * @returns the kind, or undefined.
 */
export function kindOfItemName(name: string): CanvasKind | undefined {
  if (name.includes('\\')) return undefined
  const segments = name.split('/')
  if (segments.length !== 2) return undefined
  if (segments.some(segment => segment.length === 0 || segment === '.' || segment === '..')) return undefined
  const [directory, file] = segments
  const kind = kindOfDirectoryName(directory as string)
  if (kind === undefined) return undefined
  return file!.toLowerCase().endsWith(ITEM_EXTENSION) ? kind : undefined
}

/**
 * The display title of a pad-relative item name (basename without the
 * extension). Non-item names return their basename unchanged.
 * @param name - pad-relative name.
 * @returns the title shown in the list and the header.
 */
export function titleOfItemName(name: string): string {
  const base = basenameOf(name)
  return base.toLowerCase().endsWith(ITEM_EXTENSION)
    ? base.slice(0, -ITEM_EXTENSION.length)
    : base
}

/**
 * Order item names for display: names the index lists keep the index's order,
 * everything else follows in code-unit order (an externally created file is
 * appended after the known ones, deterministically). Note that `ctx.fs`
 * reports no mtime, so the index — not a timestamp — is what orders the pad.
 * @param names - every pad-relative name found on disk.
 * @param order - the index's recorded order.
 * @returns a new, ordered array.
 */
export function orderItemNames(names: readonly string[], order: readonly string[]): string[] {
  const rank = new Map<string, number>()
  for (const name of order) {
    if (!rank.has(name)) rank.set(name, rank.size)
  }
  return [...names].sort((a, b) => {
    const rankA = rank.get(a)
    const rankB = rank.get(b)
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB
    if (rankA !== undefined) return -1
    if (rankB !== undefined) return 1
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/** One item as the list surface needs it. */
export interface CanvasListItem {
  /** Pad-relative name (`文章/第一章 雨夜.md`) — the handle every call takes. */
  readonly name: string
  /** Display title (basename without `.md`). */
  readonly title: string
  /** Which kind this item is; the directory it lives in. */
  readonly kind: CanvasKind
  /** Whether the index hides it from the list (the file is untouched). */
  readonly archived: boolean
  /** Absolute host path — what the copy-path gesture puts on the clipboard. */
  readonly absolutePath: string
  /** Workspace-relative path — what the status bar shows. */
  readonly relativePath: string
  /** Byte size when the backend reports it. */
  readonly size: number | null
}

/** Failure vocabulary shared by every mutating call. */
export type CanvasError =
  /** The file changed since the caller read it; the write was refused. */
  | 'stale'
  /** A create named an item that already exists. */
  | 'exists'
  /** The item is not there (deleted or renamed outside the pad). */
  | 'missing'
  /** The name is not a legal item name (traversal, foreign directory, no extension). */
  | 'invalid-name'
  /** The deployment's sandbox refused the write. */
  | 'denied'
  /** Any other filesystem failure. */
  | 'io'

/** List one workspace's pad. */
export interface CanvasListRequest {
  /** Absolute workspace root (the host joins the pad directory onto it). */
  readonly dir: string
}

/** The pad's current items, displayed order first. */
export interface CanvasListResult {
  /** Active (non-archived) items in display order. */
  readonly items: readonly CanvasListItem[]
  /** Archived items in display order. */
  readonly archived: readonly CanvasListItem[]
}

/** Read one item's text. */
export interface CanvasReadRequest {
  readonly dir: string
  /** Pad-relative name. */
  readonly name: string
}

/** One item's text with the freshness token a later write must present. */
export interface CanvasReadResult {
  readonly content: string
  readonly version: string
  readonly absolutePath: string
  readonly relativePath: string
}

/** A read either returns the item or reports one code from the shared vocabulary. */
export type CanvasReadOutcome =
  | ({ readonly ok: true } & CanvasReadResult)
  | { readonly ok: false; readonly error: CanvasError }

/** Create a new item; the host refuses a title that already exists. */
export interface CanvasCreateRequest {
  readonly dir: string
  readonly kind: CanvasKind
  /** Display title; the host sanitizes it and appends `.md`. */
  readonly title: string
  /** Initial body. */
  readonly content: string
}

/** Overwrite an existing item, guarded by the version last read. */
export interface CanvasWriteRequest {
  readonly dir: string
  readonly name: string
  readonly content: string
  readonly version: string
}

/** The receipt of a successful create/write. */
export interface CanvasWriteValue {
  readonly name: string
  readonly title: string
  readonly version: string
  readonly absolutePath: string
  readonly relativePath: string
  readonly operation: 'create' | 'update'
}

/** A create/write either lands or reports one code from the shared vocabulary. */
export type CanvasWriteResult =
  | ({ readonly ok: true } & CanvasWriteValue)
  | { readonly ok: false; readonly error: CanvasError }

/** Move one item in or out of the archive set (the file is never touched). */
export interface CanvasArchiveRequest {
  readonly dir: string
  readonly name: string
  readonly archived: boolean
}

/** The archive gesture's receipt. */
export type CanvasArchiveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: CanvasError }

/* ============================================================================
 * The v2 canvas space (主题画布空间): the deployment-level board vocabulary.
 * One canvas = one topic = one `canvas.json` under the deployment state dir
 * (`$DSH_HOME/state/canvas/<canvasId>/`). The card board is the primary
 * surface; every card is small, so the whole board lives in the one file and
 * every mutation is a version-guarded rewrite of it (the v1 fence pattern,
 * re-rooted at the state dir — see the package Agent Note).
 * ========================================================================= */

/** The canvas metadata file inside one canvas's state directory. */
export const CANVAS_FILE_NAME = 'canvas.json'

/** The state dir's own name under `$DSH_HOME/state/` (the datasets precedent). */
export const CANVAS_STATE_DIR_NAME = 'canvas'

/** The content card kinds, in the order the board's filter chips offer them. */
export const BOARD_CARD_KINDS = ['fragment', 'question', 'grounding', 'reference', 'document'] as const

/** One content card kind. */
export type BoardCardKind = (typeof BOARD_CARD_KINDS)[number]

/** The card statuses; `proposed` is the agent-contribution entrance (ghost). */
export const BOARD_CARD_STATUSES = ['proposed', 'kept', 'archived'] as const

/** One card status. Archiving hides and restores; deleting is its own verb that drops the card. */
export type BoardCardStatus = (typeof BOARD_CARD_STATUSES)[number]

/** The question card lifecycle states. */
export const QUESTION_STATES = ['open', 'exploring', 'answered'] as const

/** One question lifecycle state; `answered` is only ever user-settled. */
export type QuestionState = (typeof QUESTION_STATES)[number]

/** Longest accepted canvas title, in code units. */
export const MAX_CANVAS_TITLE_LENGTH = 80

/**
 * Longest accepted card text, in code units. Cards are small by design — but
 * "paste a whole document in to read it" is a core scene, and a silent 8000
 * cut was data loss (a pasted HTML document lost its tail). 256KB per card
 * keeps canvas.json's whole-board reads/writes in the milliseconds even with
 * dozens of big cards; the real `assets/` pointer-out is M4's.
 */
export const MAX_CARD_TEXT_LENGTH = 256_000

/** Longest accepted comment text, in code units. */
export const MAX_COMMENT_TEXT_LENGTH = 4000

/** Whether a value is one of the five content card kinds. */
export function isBoardCardKind(value: unknown): value is BoardCardKind {
  return typeof value === 'string' && (BOARD_CARD_KINDS as readonly string[]).includes(value)
}

/* --------------------------------------------------------------- categories */

/**
 * One card's category. Since stage ⑤ a canvas owns its catalog, so this is a
 * category id rather than the closed five: `fragment`…`document` are always in
 * it, a custom id is `cat_…`. Behavior that only the built-ins get (the
 * question lifecycle, the document heading) still switches on `BoardCardKind`,
 * never on this.
 */
export type CardCategoryId = string

/** Longest accepted category label, in code units (a chip's worth of words). */
export const MAX_CATEGORY_LABEL_LENGTH = 24

/** The prefix every custom category id carries, so none can shadow a built-in. */
export const CUSTOM_CATEGORY_ID_PREFIX = 'cat_'

/** Whether a value is a usable category id: one of the built-ins, or a custom one. */
export function isCardCategoryId(value: unknown): value is CardCategoryId {
  if (typeof value !== 'string') return false
  return isBoardCardKind(value)
    || new RegExp(`^${CUSTOM_CATEGORY_ID_PREFIX}[a-z0-9]{9,32}$`).test(value)
}

/** One row of a canvas's category catalog. */
export interface BoardCategory {
  readonly id: CardCategoryId
  /**
   * The label as the operator typed it. Empty means "show the built-in's
   * localized name" — only built-ins can be empty, so switching the host
   * language still renames 「灵感」→"Fragment" until the user overwrites it.
   */
  label: string
  /** Sort key for the chip strip; gaps are fine, the read re-sorts by it. */
  order: number
  /**
   * False hides the chip and refuses new cards, but never hides the cards
   * already filed under it — that is what makes retiring a category a
   * reversible act (the alternative was dropping a card's whole row).
   */
  enabled: boolean
  /**
   * The type's brief (card types, P1a): what the user wants this kind of card
   * to hold and look like, written for the agent in the card editor — the same
   * markdown, `draw://` lines naming {@link briefDrawings}. Constrains nothing.
   */
  brief?: string
  /** The brief's drawings, by id — the same shape a card's `drawings` has. */
  briefDrawings?: Record<string, CanvasStroke[]>
  /** The adopted definition; absent means a plain note card, as before. */
  definition?: TypeDefinition
  /** The agent's pending draft (one at a time; a new draft replaces it). */
  proposal?: TypeProposal
  /** Every adoption so far, oldest first (summaries only — no rollback). */
  history?: TypeRevision[]
  /**
   * Set on a category the AGENT started (`canvas_propose_type` with no kind):
   * retired until its first proposal is adopted, and deleted if rejected.
   */
  draft?: true
  /**
   * The genre role this row fills (创作体裁, 2026-10-04): set when a genre
   * seeded it, so the genre still finds "its" category after the user renames
   * the label. Owned by the genre verb — the catalog verb carries it over.
   */
  role?: string
}

/** The catalog a canvas starts with: the five built-ins, unrenamed, all on. */
export function defaultCategories(): BoardCategory[] {
  return BOARD_CARD_KINDS.map((kind, index) => ({
    id: kind,
    label: '',
    order: (index + 1) * 10,
    enabled: true,
  }))
}

/* ------------------------------------------------------------ genres (创作体裁) */

/** A genre id: lowercase, the shape a package names itself by (`novel`, `thesis`). */
export function isGenreId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(value)
}

/** A category role a genre seeds (`character`, `foreshadow`). */
export function isCategoryRole(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(value)
}

/** One category a genre seeds when a canvas selects it. */
export interface GenreCategorySeed {
  readonly role: string
  readonly label: string
  readonly brief?: string
  readonly definition?: TypeDefinition
}

/**
 * What a genre plugin registers with the canvas (`ctx.canvasBoard.registerGenre`).
 * The canvas stays generic: it seeds the categories, records the choice on the
 * board, and lets the genre's own plugin bring the tools and surfaces.
 */
export interface CanvasGenreDefinition {
  readonly id: string
  /** The name the genre menu shows (「长篇小说」). */
  readonly label: string
  /** This version's id; a user's own version names the one it came from in `base`. */
  readonly version: string
  readonly base?: string
  /** One or two sentences under the label. */
  readonly description: string
  readonly categories: readonly GenreCategorySeed[]
  /**
   * The agent row that grants the genre's tools. A session whose preset carries
   * no such row cannot use the genre, so the binding chip stays away there.
   */
  readonly agentRow?: string
  /**
   * The genre's own surfaces are the canvas's 成稿 (the novel's chapters, say):
   * the 成稿 face renders the genre's `canvas.board.manuscripts` entry, and the
   * canvas's own manuscript gestures (「让 Agent 写成稿」, 「转为成稿」) step
   * aside on its canvases, so a work never has two places its text lives.
   */
  readonly ownsManuscripts?: boolean
  /**
   * The genre's top faces (with `ownsManuscripts`). Without it a genre canvas
   * keeps the canvas's 卡板 · 连线 · 成稿. With it the faces read 成稿 · 卡板 ·
   * the genre's own face `view` (its `canvas.board.view` entry), 连线 becomes
   * the 卡板 face's second layout, and the canvas opens on 成稿 — on 卡板 while
   * the genre has written nothing. Each label is the genre's
   * `canvas.board.tab` entry (the novel: 章节 · 设定 · 故事).
   */
  readonly faces?: CanvasGenreFaces
  /**
   * The genre's say in the canvas tools. On the genre's canvases `canvas_read`
   * and `canvas_write` stay the one place the agent reads and writes cards,
   * and hand the genre's own categories (those with a `role`) to these hooks:
   * the genre knows its refs, duplicate rules and what lands live, so a card
   * never has two tools that disagree about it.
   */
  readonly agent?: CanvasGenreAgent
}

/**
 * The session a genre hook runs under (the host `Session`, which fences its
 * writes). Structural here: this module is shared with the browser half, and
 * the host session types do not belong in the client compilation.
 */
export type GenreHookSession = object

/** One agent card write `canvas_write` hands a genre (the model's arguments, untouched). */
export interface CanvasGenreCardWrite {
  readonly canvasId: string
  readonly kind?: string
  /** The card to patch: an id or any handle the genre reads (`c3`, `#12`, a name). */
  readonly cardId?: string
  readonly fields?: Readonly<Record<string, unknown>>
  readonly text?: string
  readonly comment?: string
}

/**
 * A genre's hooks into the canvas tools. Every answer is model-facing text;
 * `undefined` means "not one of mine" and the canvas answers generically.
 */
export interface CanvasGenreAgent {
  /** The genre's own cards as one line each (optionally one category's, by id). */
  cardLines(request: { readonly canvasId: string; readonly kind?: string; readonly includeArchived: boolean }, session: GenreHookSession): Promise<readonly string[]>
  /** One of the genre's cards in full, or undefined when the handle names none of them. */
  cardDetail(request: { readonly canvasId: string; readonly cardId: string }, session: GenreHookSession): Promise<string | undefined>
  /** Create or patch one of the genre's cards, or undefined when the kind / card is not the genre's. */
  writeCard(request: CanvasGenreCardWrite, session: GenreHookSession): Promise<string | undefined>
  /** A card id from any handle the genre reads, or undefined. */
  resolveCard(request: { readonly canvasId: string; readonly token: string }, session: GenreHookSession): Promise<string | undefined>
  /** The genre's 成稿 listing for `canvas_read` (with `ownsManuscripts`): the novel's chapters, in order. */
  manuscripts?(request: { readonly canvasId: string }): Promise<string>
  /** What `canvas_write` op=manuscript answers on the genre's canvases (with `ownsManuscripts`). */
  readonly manuscriptGuide?: string
}

/** The genre's own top faces (`CanvasGenreDefinition.faces`). */
export interface CanvasGenreFaces {
  /** The face's key: `canvas.board.view` and `canvas.board.tab` are keyed `genreKey(genre, view)`. */
  readonly view: string
  /**
   * A second face read FIRST, before 成稿 (the novel's 规划), keyed the same
   * way. A fresh canvas of the genre opens on it while nothing is written.
   */
  readonly lead?: string
  /** A third face read LAST, after the view (the novel's 灵感), keyed the same way. */
  readonly extra?: string
  /**
   * The genre's own face in the 卡板 seat (the novel's 设定): it replaces the
   * card wall on this genre's canvases — its scopes and 网格 / 连线 tools go
   * with it — keyed the same way. Plain canvases keep their 卡板.
   */
  readonly board?: string
}

/** One registered genre as the browser lists it. */
export interface CanvasGenreSummary {
  readonly id: string
  readonly label: string
  readonly version: string
  readonly base?: string
  readonly description: string
  readonly roles: readonly { readonly role: string; readonly label: string }[]
  readonly agentRow?: string
  readonly ownsManuscripts?: boolean
  readonly faces?: CanvasGenreFaces
}

/** The genre one canvas selected (absent on a canvas without one — the default). */
export interface BoardGenre {
  readonly id: string
  readonly version: string
  readonly selectedAt: string
  /**
   * The built-in categories the genre stepped aside when it was selected
   * (empty ones only); clearing the genre turns exactly these back on.
   */
  readonly hid?: readonly BoardCardKind[]
}

/** Read the untrusted `genre` field; anything unusable reads as no genre. */
export function normalizeBoardGenre(raw: unknown): BoardGenre | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (!isGenreId(record['id'])) return undefined
  if (typeof record['version'] !== 'string' || record['version'].length === 0) return undefined
  if (typeof record['selectedAt'] !== 'string') return undefined
  const hid = Array.isArray(record['hid']) ? BOARD_CARD_KINDS.filter(kind => (record['hid'] as unknown[]).includes(kind)) : []
  return {
    id: record['id'], version: record['version'].slice(0, 80), selectedAt: record['selectedAt'],
    ...(hid.length === 0 ? {} : { hid }),
  }
}

/** The category one canvas fills a role with, if it has one. */
export function categoryOfRole(board: Pick<CanvasBoard, 'categories'>, role: string): BoardCategory | undefined {
  return board.categories.find(category => category.role === role)
}

/**
 * Turn operator input into a usable category label, or undefined when nothing
 * usable is left. A label is display text on a chip, not a file name.
 * @param raw - whatever the operator typed.
 * @returns the sanitized label, or undefined when it is empty.
 */
export function sanitizeCategoryLabel(raw: string): string | undefined {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, MAX_CATEGORY_LABEL_LENGTH)
}

/**
 * Read an untrusted `categories[]` into a catalog. Tolerant like every other
 * board read, with two guarantees: the five built-ins are always present (a
 * card whose kind was hand-deleted must still load), and every row is unique
 * by id and sorted by `order`.
 * @param raw - the parsed `categories` field.
 * @returns the catalog, built-ins first when the file carried none of them.
 */
export function normalizeCategories(raw: unknown): BoardCategory[] {
  const rows = Array.isArray(raw) ? raw : []
  const byId = new Map<CardCategoryId, BoardCategory>()
  let slot = 0
  for (const entry of rows) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    if (!isCardCategoryId(record['id'])) continue
    if (byId.has(record['id'])) continue
    const label = typeof record['label'] === 'string' ? record['label'] : ''
    byId.set(record['id'], {
      id: record['id'],
      // A custom row with no label is unusable on screen; fall back to its id.
      label: label === '' && !isBoardCardKind(record['id']) ? record['id'] : label.slice(0, MAX_CATEGORY_LABEL_LENGTH),
      order: typeof record['order'] === 'number' && Number.isFinite(record['order'])
        ? Math.floor(record['order'])
        : (slot += 1) * 10,
      enabled: record['enabled'] !== false,
      ...categoryTypeOf(record),
      ...(isCategoryRole(record['role']) ? { role: record['role'] } : {}),
    })
  }
  for (const kind of BOARD_CARD_KINDS) {
    if (byId.has(kind)) continue
    // The built-in's own default slot, not 0: a legacy file with no
    // `categories` at all must come back in the chip order the board was
    // designed with (灵感 问题 共识 来源 文档), not alphabetically.
    byId.set(kind, { id: kind, label: '', order: (BOARD_CARD_KINDS.indexOf(kind) + 1) * 10, enabled: true })
  }
  const merged = [...byId.values()]
  merged.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  return merged
}

/**
 * The type half of one untrusted category row (brief, definition, proposal,
 * draft mark), each read tolerantly: a bad part drops out alone.
 * @param record - one parsed `categories[]` entry.
 * @returns only the parts that survived.
 */
export function categoryTypeOf(record: Readonly<Record<string, unknown>>): Pick<BoardCategory, 'brief' | 'briefDrawings' | 'definition' | 'proposal' | 'history' | 'draft'> {
  const part: { brief?: string; briefDrawings?: Record<string, CanvasStroke[]>; definition?: TypeDefinition; proposal?: TypeProposal; history?: TypeRevision[]; draft?: true } = {}
  if (typeof record['brief'] === 'string' && record['brief'].trim() !== '') part.brief = record['brief'].slice(0, MAX_TYPE_BRIEF_LENGTH)
  const drawings = normalizeDrawings(record['briefDrawings'])
  if (hasDrawings(drawings)) part.briefDrawings = drawings
  const definition = normalizeDefinition(record['definition'])
  if (definition !== undefined) part.definition = definition
  const proposal = normalizeTypeProposal(record['proposal'])
  if (proposal !== undefined) part.proposal = proposal
  const history = normalizeTypeHistory(record['history'])
  if (history.length > 0) part.history = history
  if (record['draft'] === true) part.draft = true
  return part
}

/**
 * File the cards that outlived their catalog. A custom category row can go
 * missing from a hand-edited file while cards still carry its id — dropping
 * those cards is data loss, so the row comes back instead, last in the strip,
 * named after its own id and free to rename or retire from there.
 * @param categories - the catalog as read.
 * @param kinds - every kind the cards on this board carry.
 * @returns the same array when nothing was missing, otherwise a new one.
 */
export function reconcileCategories(
  categories: readonly BoardCategory[],
  kinds: Iterable<CardCategoryId>,
): BoardCategory[] {
  const known = new Set(categories.map(category => category.id))
  let last = categories.reduce((max, category) => Math.max(max, category.order), 0)
  const extra: BoardCategory[] = []
  for (const kind of kinds) {
    if (known.has(kind) || !isCardCategoryId(kind)) continue
    known.add(kind)
    last += 10
    extra.push({ id: kind, label: isBoardCardKind(kind) ? '' : kind, order: last, enabled: true })
  }
  return extra.length === 0 ? [...categories] : [...categories, ...extra]
}

/** The catalog's enabled rows, in strip order. */
export function enabledCategories(categories: readonly BoardCategory[]): BoardCategory[] {
  return categories.filter(category => category.enabled)
}

/** Whether a value is one of the three card statuses. */
export function isBoardCardStatus(value: unknown): value is BoardCardStatus {
  return typeof value === 'string' && (BOARD_CARD_STATUSES as readonly string[]).includes(value)
}

/** Whether a value is one of the three question lifecycle states. */
export function isQuestionState(value: unknown): value is QuestionState {
  return typeof value === 'string' && (QUESTION_STATES as readonly string[]).includes(value)
}

/**
 * The shape every canvas id must have. The id names a state directory, so it
 * is validated before any path is joined from it — anything else (traversal,
 * separators, a foreign prefix) is refused before the filesystem sees it.
 * @param value - the id a wire request carried.
 * @returns the id when usable, or undefined.
 */
export function normalizeCanvasId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return /^canvas_[a-z0-9]{8,40}$/.test(value) ? value : undefined
}

/**
 * Turn operator input into a usable canvas title, or undefined when nothing
 * usable is left. A canvas title is display text, not a file name (the id is
 * the directory), so only whitespace is normalized and the result capped.
 * @param raw - whatever the operator typed.
 * @returns the sanitized title, or undefined when it is empty.
 */
export function sanitizeCanvasTitle(raw: string): string | undefined {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, MAX_CANVAS_TITLE_LENGTH)
}

/**
 * Build one id. Ids are time-ordered base36 (a ULID-flavoured shape:
 * `canvas_01J…`), which keeps the state dir's lexical order chronological;
 * the caller supplies the time and the randomness so this module stays pure.
 * @param prefix - `canvas`, `c` (card), `m` (comment), `cat` (category row) or
 * `lane` (a link-view container — only the client ever creates one, so it mints
 * the id the rename gesture later refers back to) or `ms` (a manuscript).
 * @param timeMs - milliseconds since the epoch.
 * @param random - lowercase base36 randomness (host supplies `node:crypto`).
 * @returns the id.
 */
export function makeBoardId(prefix: 'canvas' | 'c' | 'm' | 'cat' | 'lane' | 'ms', timeMs: number, random: string): string {
  return `${prefix}_${timeMs.toString(36).padStart(9, '0')}${random.toLowerCase().replace(/[^a-z0-9]/g, '')}`
}

/** Where a card's content came from. */
export interface BoardCardSource {
  readonly type: 'url' | 'file' | 'paste'
  /** The url, the absolute file path, or a short paste note. */
  readonly ref: string
  /** Display title (a fetched page title, the item name). */
  readonly title?: string
}

/** One comment on a card. */
export interface BoardComment {
  readonly id: string
  readonly author: 'user' | 'agent'
  readonly text: string
  readonly createdAt: string
}

/* --------------------------------------------------- freehand drawing (§11.3) */

/**
 * The drawing's LOGICAL box: every stored point lives inside it, whatever the
 * pad's on-screen width. Device-independent units are the whole point — a
 * stroke drawn in a 378px sidebar must still land in the same place when the
 * panel is wide, so the pad maps pointer pixels into this box on the way in and
 * the renderer scales the box back out with one `viewBox` (§11.3's "存归一化
 * 坐标这条不变").
 */
export const DRAW_BOX = { width: 600, height: 400 } as const

/** Most strokes one card holds. A drawing is a note, not a sketchbook. */
export const MAX_DRAW_STROKES = 60

/** Most sampled points in one stroke (the pad samples by distance, not count). */
export const MAX_DRAW_POINTS = 120

/** Widest a pen half-width may be, in the logical box's units. */
export const MAX_DRAW_WIDTH = 14

/** One sampled point: box units, plus the pen's half-width at that instant. */
export interface CanvasDrawPoint {
  readonly x: number
  readonly y: number
  readonly w: number
}

/**
 * Which token a stroke inks with. Deliberately NOT a colour: a drawing must
 * follow the theme the way every other surface here does, so the renderer owns
 * the mapping and the card stores the intent.
 */
export type CanvasStrokeColor = 'ink' | 'faint'

/**
 * How broad a pen a stroke was drawn with. `medium` is the default and is never
 * stored, so a stroke from before widths existed reads as 中 (2026-09-28).
 */
export type CanvasStrokeSize = 'thin' | 'medium' | 'bold'

/** One unbroken stroke: the sampled points, in the order they were drawn. */
export interface CanvasStroke {
  readonly pts: readonly CanvasDrawPoint[]
  readonly color: CanvasStrokeColor
  /** The pen width; absent means `medium`. */
  readonly size?: CanvasStrokeSize
}

/** Whether a value is a pen width the renderer knows. */
export function isCanvasStrokeSize(value: unknown): value is CanvasStrokeSize {
  return value === 'thin' || value === 'medium' || value === 'bold'
}

/** Whether a value is a stroke colour the renderer knows how to ink. */
export function isCanvasStrokeColor(value: unknown): value is CanvasStrokeColor {
  return value === 'ink' || value === 'faint'
}

/** One finite number inside `[min, max]`, or undefined (never a rounded guess). */
function boxNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, value))
}

/**
 * Read an untrusted drawing into the strokes this package can actually draw.
 * Per-entry problems drop that entry; the rest survive, because a hand-edited
 * `canvas.json` must never make a card unreadable (§11.3's per-field rule).
 * A stroke needs two points to be a line, and a point is kept only with a
 * finite coordinate pair and a positive width.
 * @param raw - a `draw` value from a file or a wire request.
 * @returns at most {@link MAX_DRAW_STROKES} well-formed strokes.
 */
export function normalizeDraw(raw: unknown): CanvasStroke[] {
  if (!Array.isArray(raw)) return []
  const strokes: CanvasStroke[] = []
  for (const entry of raw as unknown[]) {
    if (strokes.length >= MAX_DRAW_STROKES) break
    if (typeof entry !== 'object' || entry === null) continue
    const points = (entry as Record<string, unknown>)['pts']
    const color = (entry as Record<string, unknown>)['color']
    const size = (entry as Record<string, unknown>)['size']
    if (!Array.isArray(points)) continue
    const pts: CanvasDrawPoint[] = []
    for (const item of points as unknown[]) {
      if (pts.length >= MAX_DRAW_POINTS) break
      if (typeof item !== 'object' || item === null) continue
      const point = item as Record<string, unknown>
      const x = boxNumber(point['x'], 0, DRAW_BOX.width)
      const y = boxNumber(point['y'], 0, DRAW_BOX.height)
      const w = boxNumber(point['w'], 0.5, MAX_DRAW_WIDTH)
      if (x === undefined || y === undefined || w === undefined) continue
      pts.push({ x, y, w })
    }
    if (pts.length < 2) continue
    strokes.push({
      pts,
      color: isCanvasStrokeColor(color) ? color : 'ink',
      ...(isCanvasStrokeSize(size) && size !== 'medium' ? { size } : {}),
    })
  }
  return strokes
}

/** Most drawings one card holds (each is its own block in the card's flow). */
export const MAX_CARD_DRAWINGS = 12

/**
 * The id the card's first drawing has always had: a card from before drawings
 * could sit between paragraphs stored ONE drawing under `draw`, which the read
 * files under this id. The body names no place for it, so it renders last,
 * where it always was.
 */
export const LEGACY_DRAWING_ID = 'main'

const DRAWING_ID = /^[a-z0-9]{1,16}$/

/** Whether a string can name one drawing on a card (and so appear in a `draw://` pointer). */
export function isDrawingId(value: unknown): value is string {
  return typeof value === 'string' && DRAWING_ID.test(value)
}

/**
 * Read an untrusted drawings map: a bad id or an inkless drawing drops out,
 * the rest survive, in the order they were written.
 * @param raw - a `drawings` value from a file or a wire request.
 * @returns at most {@link MAX_CARD_DRAWINGS} drawings, each with ink.
 */
export function normalizeDrawings(raw: unknown): Record<string, CanvasStroke[]> {
  const drawings: Record<string, CanvasStroke[]> = {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return drawings
  let count = 0
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_CARD_DRAWINGS) break
    if (!isDrawingId(id)) continue
    const strokes = normalizeDraw(value)
    if (strokes.length === 0) continue
    drawings[id] = strokes
    count += 1
  }
  return drawings
}

/** Whether a drawings map holds any ink at all. */
export function hasDrawings(drawings: Readonly<Record<string, readonly CanvasStroke[]>> | undefined): boolean {
  return drawings !== undefined && Object.values(drawings).some(strokes => strokes.length > 0)
}

/* ------------------------------------------------------------- board layout (§11.3) */

/**
 * The unit a board lays itself out in — {@link DRAW_BOX} under its other name,
 * because the link view and the pen share one frame (§11.3). It is a UNIT and
 * not a viewport: the link view pans, so a card parked at `x: 900` is legal
 * even though it is past the frame's right edge. What must never happen is a
 * stored screen pixel, which would put every card in the wrong place the next
 * time the panel is a different width.
 */
export const LAYOUT_BOX = DRAW_BOX

/** Longest accepted lane title, in code units (a lane header's worth of words). */
export const MAX_LANE_LABEL_LENGTH = 24

/** Most lines one board holds. */
export const MAX_BOARD_LINKS = 400

/** Most lanes one board holds. */
export const MAX_BOARD_LANES = 40

/** Smallest lane a resize may leave, in layout units — below it the title stops fitting. */
export const MIN_LANE_SIZE = { width: 150, height: 80 } as const

/**
 * One line between two cards. There is no direction to store: the line reads
 * both ways on screen, and giving it one is a later stage's question, not this
 * field's.
 */
export interface BoardLink {
  readonly from: string
  readonly to: string
}

/** One lane: a titled box, and the cards parked inside it belong to it. */
export interface BoardLane {
  readonly id: string
  /** May be empty — the client then shows its own placeholder; words are not this layer's job. */
  readonly label: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** One card's place on the board, as a layout write carries it. */
export interface BoardCardPosition {
  readonly id: string
  readonly x: number
  readonly y: number
}

/**
 * One finite layout number as a whole unit (a drag's sub-pixel jitter is not
 * worth a decimal place, and the state file is meant to read like text), or
 * undefined. Deliberately NOT clamped into the frame — see {@link LAYOUT_BOX}.
 */
function layoutNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.round(Math.min(1_000_000, Math.max(-1_000_000, value)))
}

/** A lane title as display text: control codes and runs of space folded, then capped. */
function laneLabelOf(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LANE_LABEL_LENGTH)
}

/** The key a line is deduplicated by: `{a,b}` and `{b,a}` are the same line. */
function linkKey(from: string, to: string): string {
  return from < to ? `${from} ${to}` : `${to} ${from}`
}

/**
 * Read an untrusted `lanes[]`. A row needs a usable id and finite geometry; the
 * rectangle's floor is {@link MIN_LANE_SIZE} because a lane whose title no
 * longer fits is not a lane. Junk rows drop out and the rest survive — the
 * board's per-field tolerance, so a hand-edited file never makes a canvas
 * unopenable.
 * @param raw - the parsed `lanes` field, or a request's desired lanes.
 * @returns at most {@link MAX_BOARD_LANES} well-formed, id-unique lanes.
 */
export function normalizeLanes(raw: unknown): BoardLane[] {
  if (!Array.isArray(raw)) return []
  const lanes: BoardLane[] = []
  const seen = new Set<string>()
  for (const entry of raw as unknown[]) {
    if (lanes.length >= MAX_BOARD_LANES) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const id = record['id']
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue
    const x = layoutNumber(record['x'])
    const y = layoutNumber(record['y'])
    const w = layoutNumber(record['w'])
    const h = layoutNumber(record['h'])
    if (x === undefined || y === undefined || w === undefined || h === undefined) continue
    seen.add(id)
    lanes.push({
      id,
      label: laneLabelOf(record['label']),
      x,
      y,
      w: Math.max(MIN_LANE_SIZE.width, w),
      h: Math.max(MIN_LANE_SIZE.height, h),
    })
  }
  return lanes
}

/**
 * Read an untrusted `links[]`. Both ends must name a card this board holds: a
 * line to a card that is not there would be drawn to nowhere, and dropping it
 * loses nothing but the line. One unordered pair is kept once — dragging the
 * same two cards together twice is one line, not two.
 * @param raw - the parsed `links` field, or a request's desired links.
 * @param cardIds - every card id the board has (archived ones count: hiding a
 * card is not deleting it, and its lines should come back when it is restored).
 * @returns at most {@link MAX_BOARD_LINKS} well-formed lines.
 */
export function normalizeLinks(raw: unknown, cardIds: Iterable<string>): BoardLink[] {
  if (!Array.isArray(raw)) return []
  const known = new Set(cardIds)
  const links: BoardLink[] = []
  const seen = new Set<string>()
  for (const entry of raw as unknown[]) {
    if (links.length >= MAX_BOARD_LINKS) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const from = record['from']
    const to = record['to']
    if (typeof from !== 'string' || typeof to !== 'string') continue
    if (from === to || !known.has(from) || !known.has(to)) continue
    const key = linkKey(from, to)
    if (seen.has(key)) continue
    seen.add(key)
    links.push({ from, to })
  }
  return links
}

/**
 * Read an untrusted `positions[]` — the drag payload of a layout write. A row
 * needs a card id and a complete, finite pair; one card is written once (first
 * row wins) so a caller cannot fight itself over the same card. Which ids the
 * board actually has is the store's question, not this read's.
 * @param raw - the request's `positions` field.
 * @returns the well-formed placements, deduplicated by card id.
 */
export function normalizePositions(raw: unknown): BoardCardPosition[] {
  if (!Array.isArray(raw)) return []
  const positions: BoardCardPosition[] = []
  const seen = new Set<string>()
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const id = record['id']
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue
    const x = layoutNumber(record['x'])
    const y = layoutNumber(record['y'])
    if (x === undefined || y === undefined) continue
    seen.add(id)
    positions.push({ id, x, y })
  }
  return positions
}

/** One board card. */
export interface BoardCard {
  readonly id: string
  /** The category this card is filed under (a catalog id, stage ⑤). */
  kind: CardCategoryId
  text: string
  source?: BoardCardSource
  status: BoardCardStatus
  /** Present only on question cards. */
  question?: { state: QuestionState }
  comments: BoardComment[]
  /**
   * The card's drawings by id, absent when nothing was ever inked (§11.4's
   * field, grown from one drawing to several). The text places each one with
   * a `![](draw://<id>)` line; one the text does not place renders last.
   */
  drawings?: Record<string, CanvasStroke[]>
  /**
   * The card's field values under its category's definition (card types,
   * P1a), by field key. A value whose field the definition dropped stays.
   */
  fields?: Record<string, FieldValue>
  /**
   * Where the card sits in the link view ({@link LAYOUT_BOX} units). Absent
   * until it is placed: the 卡板 flows cards by document order, so a board
   * nobody has arranged yet carries no numbers here at all. Stored as a PAIR —
   * half a position is not a place, so the read drops one without the other.
   */
  x?: number
  y?: number
  readonly createdBy: 'user' | 'agent'
  /**
   * An agent card that landed live (a genre's agent writes skip the ghost
   * stage) and that the user has not looked at yet — the board's 「新」 mark.
   * Opening the card, archiving it or 「全部标为已看」 clears it.
   */
  unseen?: true
  readonly createdAt: string
  updatedAt: string
}

/** The board's self-tuning counters (the rules that read them stay visible). */
export interface CanvasStats {
  proposed: { accepted: number; rejected: number }
  /** Non-archived card counts by category id (kept + proposed — what the board shows). */
  kindCounts: Record<CardCategoryId, number>
  lastActiveAt: string
}

/** Member projection of kept text cards in the bound canvas. */
export interface SharedCanvas {
  id: string
  title: string
  cards: { id: string; kind: string; category: string; text: string }[]
}

export interface SharedCardEdit {
  canvasId: string
  cardId: string
  expectedText: string
  text: string
}

/** One canvas's `canvas.json`: metadata plus every card plus the counters. */
export interface CanvasBoard {
  readonly id: string
  title: string
  attachedWorkspaces: string[]
  /** The single agent session this canvas owns; null until M2 creates it. */
  chat: { sessionId: string | null }
  /**
   * This canvas's category catalog (stage ⑤): the five built-ins plus whatever
   * the user added, in strip order. Read with defaults — a `canvas.json`
   * written before this field existed gets exactly the five.
   */
  categories: BoardCategory[]
  cards: BoardCard[]
  /**
   * The lines of the link view (stage ⑥). Read with defaults — a board written
   * before this field existed has no lines, which is exactly what the link view
   * shows: the cards, unconnected.
   */
  links: BoardLink[]
  /** This canvas's lanes (stage ⑥), same rule: absent in the file, empty here. */
  lanes: BoardLane[]
  /**
   * The canvas's manuscripts (成稿): metadata only — each body is its own
   * markdown file beside `canvas.json`. Same rule: absent in the file, empty here.
   */
  manuscripts: BoardManuscript[]
  stats: CanvasStats
  /** Set when the canvas is archived from the list (hide, restorable; deleting is its own verb). */
  archivedAt: string | null
  /** The genre this canvas selected (创作体裁); absent — the default — means a plain canvas. */
  genre?: BoardGenre
  readonly createdAt: string
  updatedAt: string
}

/** Recompute the visible kind counts from the card set (status !== archived). */
export function computeKindCounts(cards: readonly BoardCard[]): Record<CardCategoryId, number> {
  const counts: Record<CardCategoryId, number> = {}
  for (const card of cards) {
    if (card.status === 'archived') continue
    counts[card.kind] = (counts[card.kind] ?? 0) + 1
  }
  return counts
}

/** One canvas as the space's list surface needs it. */
export interface CanvasSummary {
  readonly id: string
  readonly title: string
  /** Non-archived card count (kept + proposed). */
  readonly cardCount: number
  /** Non-archived question cards still open or exploring. */
  readonly openQuestions: number
  readonly archivedAt: string | null
  readonly lastActiveAt: string
  /** The selected genre's id, when the canvas has one; every live canvas is bindable. */
  readonly genre?: string
}

/** Project one board into its list row. */
export function summarizeBoard(board: CanvasBoard): CanvasSummary {
  let cardCount = 0
  let openQuestions = 0
  for (const card of board.cards) {
    if (card.status === 'archived') continue
    cardCount += 1
    if (card.kind === 'question' && card.question !== undefined && card.question.state !== 'answered') {
      openQuestions += 1
    }
  }
  return {
    id: board.id,
    title: board.title,
    cardCount,
    openQuestions,
    archivedAt: board.archivedAt,
    lastActiveAt: board.stats.lastActiveAt,
    ...(board.genre === undefined ? {} : { genre: board.genre.id }),
  }
}

/** A fresh board's stats. */
export function emptyStats(now: string): CanvasStats {
  return { proposed: { accepted: 0, rejected: 0 }, kindCounts: {}, lastActiveAt: now }
}

/**
 * Read an untrusted card value into a well-formed card, or undefined when the
 * value is unusable (a hand-edited `canvas.json` must never make the board
 * unopenable — the bad card drops out, the rest load).
 * @param raw - one parsed `cards[]` entry.
 * @param now - timestamps for entries that lost theirs.
 * @returns the normalized card, or undefined.
 */
function normalizeCard(raw: unknown, now: string): BoardCard | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (typeof record['id'] !== 'string' || record['id'].length === 0) return undefined
  if (!isCardCategoryId(record['kind'])) return undefined
  if (typeof record['text'] !== 'string') return undefined
  const status = isBoardCardStatus(record['status']) ? record['status'] : 'kept'
  const card: BoardCard = {
    id: record['id'],
    kind: record['kind'],
    text: record['text'].slice(0, MAX_CARD_TEXT_LENGTH),
    status,
    comments: [],
    createdBy: record['createdBy'] === 'agent' ? 'agent' : 'user',
    createdAt: typeof record['createdAt'] === 'string' ? record['createdAt'] : now,
    updatedAt: typeof record['updatedAt'] === 'string' ? record['updatedAt'] : now,
  }
  const drawings = normalizeDrawings(record['drawings'])
  // A card from before drawings could interleave kept ONE, under `draw`.
  const legacy = normalizeDraw(record['draw'])
  if (legacy.length > 0 && drawings[LEGACY_DRAWING_ID] === undefined) drawings[LEGACY_DRAWING_ID] = legacy
  if (Object.keys(drawings).length > 0) card.drawings = drawings
  const fields = normalizeFieldValues(record['fields'])
  if (Object.keys(fields).length > 0) card.fields = fields
  if (record['unseen'] === true && status !== 'archived') card.unseen = true
  const x = layoutNumber(record['x'])
  const y = layoutNumber(record['y'])
  if (x !== undefined && y !== undefined) {
    card.x = x
    card.y = y
  }
  if (typeof record['source'] === 'object' && record['source'] !== null) {
    const source = record['source'] as Record<string, unknown>
    const type = source['type']
    if ((type === 'url' || type === 'file' || type === 'paste') && typeof source['ref'] === 'string') {
      card.source = {
        type,
        ref: source['ref'],
        ...(typeof source['title'] === 'string' ? { title: source['title'] } : {}),
      }
    }
  }
  if (card.kind === 'question') {
    card.question = {
      state: typeof record['question'] === 'object' && record['question'] !== null &&
        isQuestionState((record['question'] as Record<string, unknown>)['state'])
        ? (record['question'] as { state: QuestionState }).state
        : 'open',
    }
  }
  if (Array.isArray(record['comments'])) {
    for (const entry of record['comments'] as unknown[]) {
      if (typeof entry !== 'object' || entry === null) continue
      const comment = entry as Record<string, unknown>
      if (typeof comment['id'] !== 'string' || typeof comment['text'] !== 'string') continue
      card.comments.push({
        id: comment['id'],
        author: comment['author'] === 'agent' ? 'agent' : 'user',
        text: comment['text'].slice(0, MAX_COMMENT_TEXT_LENGTH),
        createdAt: typeof comment['createdAt'] === 'string' ? comment['createdAt'] : now,
      })
    }
  }
  return card
}

/**
 * Read an untrusted `canvas.json` value into a board, or undefined when the
 * value is unusable at the top level (not an object, or missing the id/title
 * the directory claims). Per-field problems degrade to defaults instead —
 * a tolerant read, exactly the pad index's rule.
 * @param raw - the parsed file content.
 * @param expectedId - the directory's id; a mismatch refuses the file.
 * @param now - timestamps for fields that lost theirs.
 * @returns the normalized board, or undefined.
 */
export function normalizeBoard(raw: unknown, expectedId: string, now: string): CanvasBoard | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (record['id'] !== expectedId) return undefined
  if (typeof record['title'] !== 'string' || record['title'].length === 0) return undefined
  const cards: BoardCard[] = []
  if (Array.isArray(record['cards'])) {
    for (const entry of record['cards'] as unknown[]) {
      const card = normalizeCard(entry, now)
      if (card !== undefined) cards.push(card)
    }
  }
  const statsRaw = typeof record['stats'] === 'object' && record['stats'] !== null
    ? record['stats'] as Record<string, unknown>
    : undefined
  const proposedRaw = typeof statsRaw?.['proposed'] === 'object' && statsRaw['proposed'] !== null
    ? statsRaw['proposed'] as Record<string, unknown>
    : undefined
  const count = (value: unknown): number => typeof value === 'number' && value >= 0 ? Math.floor(value) : 0
  const categories = reconcileCategories(
    normalizeCategories(record['categories']),
    cards.map(card => card.kind),
  )
  const genre = normalizeBoardGenre(record['genre'])
  return {
    id: expectedId,
    title: record['title'].slice(0, MAX_CANVAS_TITLE_LENGTH),
    attachedWorkspaces: Array.isArray(record['attachedWorkspaces'])
      ? (record['attachedWorkspaces'] as unknown[]).filter((w): w is string => typeof w === 'string')
      : [],
    chat: {
      sessionId: typeof (record['chat'] as Record<string, unknown> | undefined)?.['sessionId'] === 'string'
        ? (record['chat'] as { sessionId: string }).sessionId
        : null,
    },
    cards,
    categories,
    links: normalizeLinks(record['links'], cards.map(card => card.id)),
    lanes: normalizeLanes(record['lanes']),
    manuscripts: normalizeManuscripts(record['manuscripts'], cards.map(card => card.id)),
    stats: {
      proposed: {
        accepted: count(proposedRaw?.['accepted']),
        rejected: count(proposedRaw?.['rejected']),
      },
      kindCounts: computeKindCounts(cards),
      lastActiveAt: typeof statsRaw?.['lastActiveAt'] === 'string' ? statsRaw['lastActiveAt'] : now,
    },
    archivedAt: typeof record['archivedAt'] === 'string' ? record['archivedAt'] : null,
    ...(genre === undefined ? {} : { genre }),
    createdAt: typeof record['createdAt'] === 'string' ? record['createdAt'] : now,
    updatedAt: typeof record['updatedAt'] === 'string' ? record['updatedAt'] : now,
  }
}

/* ------------------------------------------------------------ manuscripts (成稿) */

/**
 * A manuscript's two states: still being written, or declared done by the
 * user. An agent write to a finished manuscript reopens it — a rewrite is
 * writing, whatever the label said.
 */
export const MANUSCRIPT_STATUSES = ['writing', 'final'] as const

/** One manuscript state. */
export type ManuscriptStatus = (typeof MANUSCRIPT_STATUSES)[number]

/** Whether a value is one of the two states. */
export function isManuscriptStatus(value: unknown): value is ManuscriptStatus {
  return typeof value === 'string' && (MANUSCRIPT_STATUSES as readonly string[]).includes(value)
}

/** The directory under one canvas's own directory that holds manuscript bodies. */
export const MANUSCRIPT_DIR_NAME = 'manuscripts'

/** Longest manuscript body, in code units (a book chapter fits; a dump does not). */
export const MAX_MANUSCRIPT_TEXT_LENGTH = 512_000

/** Most manuscripts one canvas holds (the board is read whole; metadata stays small). */
export const MAX_BOARD_MANUSCRIPTS = 100

/** Most card ids one manuscript's source lists carry, per list. */
export const MAX_MANUSCRIPT_SOURCES = 400

/**
 * Which of the canvas's cards a manuscript drew on (`used`) and which the
 * writer looked at and left out (`unused`) — the second list is the point:
 * material that did not make it is the next draft's starting place.
 */
export interface ManuscriptSources {
  used: string[]
  unused: string[]
}

/** Where a manuscript was last saved into a workspace, and what that file was then. */
export interface ManuscriptExport {
  /** The attached workspace it went to (absolute). */
  readonly workspace: string
  /** The markdown file's absolute path. */
  readonly path: string
  /** The file's freshness token right after the save: a different one means someone edited it since. */
  readonly version: string
  readonly savedAt: string
}

/**
 * One manuscript's metadata (成稿, the 2026-09-27 decision): an entity of its
 * own, not a card. The body lives in its own markdown file (`file`, under the
 * canvas's `manuscripts/` directory) so a long text never rides every board
 * read; `version` is the writer-facing counter a write must present as its
 * base — a mismatch is a conflict, never a silent overwrite.
 */
export interface BoardManuscript {
  readonly id: string
  title: string
  status: ManuscriptStatus
  /** Starts at 1; every body write adds one. */
  version: number
  /** The body file's name inside `manuscripts/<id>/` (one fresh file per version). */
  file: string
  sources: ManuscriptSources
  /** The card this manuscript was turned from (「转为成稿」), when it was. */
  fromCardId?: string
  exported?: ManuscriptExport
  readonly createdBy: 'user' | 'agent'
  lastWrittenBy: 'user' | 'agent'
  readonly createdAt: string
  updatedAt: string
}

/** One manuscript body file name: the version, then randomness so two racing writers never share one. */
export function manuscriptFileName(version: number, random: string): string {
  return `v${version}-${random.toLowerCase().replace(/[^a-z0-9]/g, '')}.md`
}

/** Whether a stored body file name is one this module could have minted (the traversal guard). */
export function isManuscriptFileName(value: unknown): value is string {
  return typeof value === 'string' && /^v[1-9][0-9]{0,8}-[a-z0-9]{1,40}\.md$/.test(value)
}

/** Whether a manuscript id has the shape `makeBoardId('ms', …)` mints (checked before any path is joined). */
export function isManuscriptId(value: unknown): value is string {
  return typeof value === 'string' && /^ms_[a-z0-9]{8,40}$/.test(value)
}

/**
 * Tidy one pair of source lists: only cards the board holds, each id once, and
 * an id in both lists counts as used (the writer drew on it after all).
 * @param raw - the untrusted `{ used, unused }` value.
 * @param cardIds - the board's card ids.
 * @returns the two lists.
 */
export function normalizeManuscriptSources(raw: unknown, cardIds: Iterable<string>): ManuscriptSources {
  const known = new Set(cardIds)
  const record = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  const pick = (value: unknown, skip: ReadonlySet<string>): string[] => {
    if (!Array.isArray(value)) return []
    const out: string[] = []
    for (const id of value as unknown[]) {
      if (typeof id !== 'string' || !known.has(id) || skip.has(id) || out.includes(id)) continue
      out.push(id)
      if (out.length >= MAX_MANUSCRIPT_SOURCES) break
    }
    return out
  }
  const used = pick(record['used'], new Set())
  return { used, unused: pick(record['unused'], new Set(used)) }
}

/**
 * Read the untrusted `manuscripts[]` value: a bad entry drops out, the rest
 * load (the card rule). Source lists lose ids the board no longer holds.
 * @param raw - the parsed `manuscripts` field.
 * @param cardIds - the board's card ids.
 * @returns at most {@link MAX_BOARD_MANUSCRIPTS} well-formed, id-unique manuscripts.
 */
export function normalizeManuscripts(raw: unknown, cardIds: readonly string[]): BoardManuscript[] {
  if (!Array.isArray(raw)) return []
  const out: BoardManuscript[] = []
  for (const entry of raw as unknown[]) {
    if (out.length >= MAX_BOARD_MANUSCRIPTS) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    if (!isManuscriptId(record['id']) || out.some(other => other.id === record['id'])) continue
    if (!isManuscriptFileName(record['file'])) continue
    const title = typeof record['title'] === 'string' ? sanitizeCanvasTitle(record['title']) : undefined
    const version = record['version']
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) continue
    const now = typeof record['createdAt'] === 'string' ? record['createdAt'] : new Date(0).toISOString()
    const manuscript: BoardManuscript = {
      id: record['id'],
      title: title ?? record['id'],
      status: isManuscriptStatus(record['status']) ? record['status'] : 'writing',
      version,
      file: record['file'],
      sources: normalizeManuscriptSources(record['sources'], cardIds),
      createdBy: record['createdBy'] === 'agent' ? 'agent' : 'user',
      lastWrittenBy: record['lastWrittenBy'] === 'agent' ? 'agent' : 'user',
      createdAt: now,
      updatedAt: typeof record['updatedAt'] === 'string' ? record['updatedAt'] : now,
    }
    if (typeof record['fromCardId'] === 'string' && record['fromCardId'].length > 0) {
      manuscript.fromCardId = record['fromCardId']
    }
    const exported = record['exported']
    if (typeof exported === 'object' && exported !== null) {
      const e = exported as Record<string, unknown>
      if (typeof e['workspace'] === 'string' && typeof e['path'] === 'string'
        && typeof e['version'] === 'string' && typeof e['savedAt'] === 'string') {
        manuscript.exported = { workspace: e['workspace'], path: e['path'], version: e['version'], savedAt: e['savedAt'] }
      }
    }
    out.push(manuscript)
  }
  return out
}

/* ---------------------------------------------------- board wire payloads */

/** Every canvas the deployment holds, as list rows. */
export interface BoardListResult {
  readonly items: readonly CanvasSummary[]
}

/** Create a canvas (a topic, optionally with workspaces attached). */
export interface BoardCreateRequest {
  readonly title: string
  readonly attachedWorkspaces?: readonly string[]
  /** Load this installed genre at birth, as selectGenre would (null/absent: plain canvas). */
  readonly genreId?: string | null
}

/** Attach a workspace to a canvas, or take one off. */
export interface BoardWorkspaceRequest {
  readonly canvasId: string
  /** An absolute path (the client offers the registered workspaces). */
  readonly workspace: string
  readonly attached: boolean
}

/** Read one board with the freshness token a later mutation must present. */
export interface BoardReadRequest {
  readonly canvasId: string
}

/** A board and the freshness token its file carried. */
export interface BoardReadResult {
  readonly board: CanvasBoard
  readonly version: string
}

/** A board read either returns the board or reports one shared error code. */
export type BoardReadOutcome =
  | ({ readonly ok: true } & BoardReadResult)
  | { readonly ok: false; readonly error: CanvasError }

/**
 * Add one user card (createdBy user, straight to kept — the board's CRUD).
 * `text` may be empty only when the card carries a drawing: a picture is
 * content, not a missing caption (§11.4).
 */
export interface BoardPutCardRequest {
  readonly canvasId: string
  /** A category id from this canvas's catalog, enabled or the write is refused. */
  readonly kind: CardCategoryId
  readonly text: string
  readonly source?: BoardCardSource
  readonly drawings?: Readonly<Record<string, readonly CanvasStroke[]>>
  /** Field values under the category's definition (tolerantly read, never refused). */
  readonly fields?: Readonly<Record<string, FieldValue>>
}

/**
 * Edit one card: text, its drawings, a status transition, or a question-state
 * transition. `drawings` arrives WHOLE and replaces the card's map — `{}`
 * clears every drawing, absent leaves them alone; the two must stay
 * distinguishable, or 「清空」 could never be saved.
 */
export interface BoardPatchCardRequest {
  readonly canvasId: string
  readonly cardId: string
  /** Refiles the card under another category (the batch bar's 「改分类」). */
  readonly kind?: CardCategoryId
  readonly text?: string
  readonly status?: BoardCardStatus
  readonly question?: { state: QuestionState }
  readonly drawings?: Readonly<Record<string, readonly CanvasStroke[]>>
  /** The card's field values, WHOLE (`{}` clears them, absent leaves them alone). */
  readonly fields?: Readonly<Record<string, FieldValue>>
}

/** Comment on one card. */
export interface BoardAddCommentRequest {
  readonly canvasId: string
  readonly cardId: string
  readonly text: string
  /** Defaults to `user`; the host-side agent path (M3) passes `agent`. */
  readonly author?: 'user' | 'agent'
}

/** Archive a canvas from the space list, or restore it (the reversible half). */
export interface BoardArchiveRequest {
  readonly canvasId: string
  readonly archived: boolean
}

/**
 * Delete one canvas for good: its directory and everything in it. The
 * irreversible half beside archive — the operator's gesture only, behind a
 * confirmation; no agent tool reaches it.
 */
export interface BoardDeleteCanvasRequest {
  readonly canvasId: string
}

/** The canvas delete's receipt (there is no board left to hand back). */
export type BoardDeleteCanvasResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: CanvasError }

/**
 * Delete one card for good: the card and every line touching it leave the
 * board in one rewrite. Operator-only, like the canvas delete.
 */
export interface BoardDeleteCardRequest {
  readonly canvasId: string
  readonly cardId: string
}

/**
 * Write this canvas's category catalog (stage ⑤): the whole desired list, in
 * strip order — rename, add and retire are all "here is the new catalog",
 * which keeps the verb as version-guarded as every other board write.
 * `archiveCardIds` rides along so retiring a category and filing away the
 * cards under it land in ONE rewrite; as two calls they could leave a retired
 * chip with live cards under it when the second one lost the version race.
 */
export interface BoardSetCategoriesRequest {
  readonly canvasId: string
  readonly categories: readonly BoardCategory[]
  readonly archiveCardIds?: readonly string[]
}

/**
 * Write the board's layout (stage ⑥): the places the caller dragged, the lanes
 * as they should read, the lines as they should be. Every field is optional and
 * **absent ≠ empty** — an omitted list is left alone, an empty one clears it —
 * the same discipline that makes a drawing's 「清空」 savable at all (§11.4).
 * One verb for the whole gesture because moving a lane moves the cards inside
 * it: as separate writes, a later one could lose the version race and leave a
 * lane with cards still parked at its old place.
 */
export interface BoardSetLayoutRequest {
  readonly canvasId: string
  readonly positions?: readonly BoardCardPosition[]
  readonly lanes?: readonly BoardLane[]
  readonly links?: readonly BoardLink[]
}

/** A mutation either lands (with the fresh board and its new token) or reports a code. */
export type BoardMutationResult =
  | ({ readonly ok: true } & BoardReadResult)
  | { readonly ok: false; readonly error: CanvasError }

/* ------------------------------------------------------------------ images (§10.3) */

/** The raster media types the host's attachment store admits. */
export const CANVAS_IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

/** One admitted media type. */
export type CanvasImageMediaType = (typeof CANVAS_IMAGE_MEDIA_TYPES)[number]

/** Whether a value is one of the four. */
export function isCanvasImageMediaType(value: unknown): value is CanvasImageMediaType {
  return typeof value === 'string' && (CANVAS_IMAGE_MEDIA_TYPES as readonly string[]).includes(value)
}

/**
 * The durable pointer to one stored image: exactly the five fields the host
 * re-derives and compares when it reads the object back, which is why a card
 * carries all five (§10.3's display arm) and never just an id.
 */
export interface CanvasImageRef {
  readonly attachmentId: string
  readonly mediaType: CanvasImageMediaType
  readonly bytes: number
  readonly width: number
  readonly height: number
}

/**
 * What the image arm can report, in the four shapes the user can act on. The
 * host's longer admission vocabulary folds into these at the store's boundary
 * — the client never sees a raw `AttachmentError` code.
 */
export type CanvasImageError =
  /** No attachment store is mounted (the whole arm degrades; text pastes still work). */
  | 'unavailable'
  /** The bytes are not one of the four raster types, or do not decode at all. */
  | 'not-image'
  /** Over the host's byte or pixel gates. */
  | 'too-large'
  /** The stored object is gone, or fails the digest check on read. */
  | 'unreadable'

/** Commit one pasted image to the host's attachment store. */
export interface BoardAttachImageRequest {
  /** Canonical base64 of the image bytes — they ride THIS request, never card text. */
  readonly data: string
  readonly mediaType: CanvasImageMediaType
  /** Browser display name; the host strips any path out of it. */
  readonly name?: string
}

/** An attach either returns the pointer to store in the card, or one image code. */
export type BoardAttachImageOutcome =
  | { readonly ok: true; readonly ref: CanvasImageRef }
  | { readonly ok: false; readonly error: CanvasImageError }

/** Fetch one stored image's bytes back for display (the resolver's read leg). */
export interface BoardImageBytesRequest {
  readonly ref: CanvasImageRef
}

/** A read either returns canonical base64, or one image code. */
export type BoardImageBytesOutcome =
  | { readonly ok: true; readonly data: string; readonly mediaType: CanvasImageMediaType }
  | { readonly ok: false; readonly error: CanvasImageError }


/* ------------------------------------------------------- summary heuristics */

/** A card summary is clamped at about this many lines (the CSS enforces it). */
export const SUMMARY_CLAMP_LINES = 6

/** A text longer than this always wears the long-card affordances (fade + count). */
export const SUMMARY_CLAMP_CHARS = 240

/** Longest derived document-card title, in code units. */
export const MAX_DOCUMENT_TITLE_LENGTH = 60

/**
 * Whether a card text is long enough that the summary clamp will actually
 * cut it — the driver for the fade and the word count (the board never
 * measures layout; the estimate is deliberately textual).
 * @param text - the card's full text.
 * @returns true when the clamp hides something.
 */
export function isLongCardText(text: string): boolean {
  if (text.length > SUMMARY_CLAMP_CHARS) return true
  let lines = 1
  for (const char of text) {
    if (char === '\n') lines += 1
    if (lines > SUMMARY_CLAMP_LINES) return true
  }
  return false
}

/** A document card's derived heading: the display title and the body that remains. */
export interface DocumentHeading {
  /** The first markdown heading's text, or the first non-empty line as-is. */
  readonly title: string
  /**
   * The text with the heading line removed (the summary does not repeat the
   * title); the whole text when the title came from the first line.
   */
  readonly body: string
}

/**
 * Derive a document card's display title: the first markdown heading when one
 * exists, otherwise the first non-empty line — never the raw document from
 * its `#` opener (the M1.5 acceptance complaint). When the title came from a
 * heading, that line leaves the body so the summary does not show it twice.
 * @param text - the document card's full text.
 * @returns the heading and the remaining body, or undefined for an empty text.
 */
export function documentHeadingOf(text: string): DocumentHeading | undefined {
  const lines = text.split('\n')
  let firstLine: string | undefined
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index]!.trim()
    if (trimmed.length === 0) continue
    if (firstLine === undefined) firstLine = trimmed
    const heading = /^#{1,6}\s+(\S.*)$/.exec(trimmed)
    if (heading !== null) {
      return {
        title: heading[1]!.trim().slice(0, MAX_DOCUMENT_TITLE_LENGTH),
        body: [...lines.slice(0, index), ...lines.slice(index + 1)].join('\n'),
      }
    }
  }
  if (firstLine === undefined) return undefined
  return { title: firstLine.slice(0, MAX_DOCUMENT_TITLE_LENGTH), body: text }
}

/* ============================================================================
 * The agent's card entrance (the main-session `canvas_write` op=card).
 * ========================================================================= */

/** The agent's card entrance (`canvas_write` op=card): proposed, awaiting the user's ✓/✗. */
export interface BoardProposeCardRequest {
  readonly canvasId: string
  /** A category id from this canvas's catalog (the tool's dynamic enum). */
  readonly kind: CardCategoryId
  readonly text: string
  readonly source?: BoardCardSource
  /** The proposal's rationale, hung on the card as an agent comment. */
  readonly comment?: string
  /** Field values, already checked against the definition by the tool. */
  readonly fields?: Readonly<Record<string, FieldValue>>
  /**
   * Land the card live instead of as a ghost: kept at once and marked
   * `unseen` for the user (a genre whose agent cards need no ✓, the novel).
   */
  readonly live?: boolean
}

/** Clear the 「新」 mark: the given cards, or every card on the canvas. */
export interface BoardMarkSeenRequest {
  readonly canvasId: string
  /** Absent: every unseen card. */
  readonly cardIds?: readonly string[]
}

/* ------------------------------------------------------------- card types (P1a) */

/**
 * Write one type's brief: the markdown and its drawings, whole (the editor
 * owns both, like a card's text and drawings). An empty brief clears it.
 */
export interface BoardSetTypeBriefRequest {
  readonly canvasId: string
  readonly kind: CardCategoryId
  readonly brief: string
  readonly drawings?: Readonly<Record<string, readonly CanvasStroke[]>>
}

/**
 * The user's answer to a type proposal. Adopt makes the definition live (and
 * enables an agent-started category); reject drops the draft — and the whole
 * category when the agent started it and no card is filed under it.
 */
export interface BoardDecideTypeRequest {
  readonly canvasId: string
  readonly kind: CardCategoryId
  readonly decision: 'adopt' | 'reject'
}

/** The agent's type draft (`canvas_propose_type`). No `kind` starts a new, pending category named `label`. */
export interface BoardProposeTypeRequest {
  readonly canvasId: string
  readonly kind?: CardCategoryId
  readonly label?: string
  readonly definition: unknown
  readonly rationale: string
  readonly renames?: unknown
  /** What the draft changes, in one line (the revision log's entry). */
  readonly summary?: string
  /** What the user asked for this round, as the agent read it. */
  readonly request?: string
}

/** A type proposal lands with the category id it was filed under. */
export type BoardProposeTypeResult =
  | ({ readonly ok: true; readonly kind: CardCategoryId } & BoardReadResult)
  | { readonly ok: false; readonly error: CanvasError }

/* --------------------------------------------------------------- focus */

/** Mark the canvas the session's tab has open (the main-session tools' target). */
export interface BoardFocusRequest {
  readonly canvasId: string
}

/** The focus gesture's receipt. */
export type BoardFocusResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: CanvasError }

/* --------------------------------------------------------------- genres (wire) */

/** Select a genre for one canvas, or clear it with `null`. */
export interface BoardSelectGenreRequest {
  readonly canvasId: string
  readonly genreId: string | null
}

/** Bind the calling session to one canvas (`null` unbinds). */
export interface BoardBindRequest {
  readonly canvasId: string | null
}

/**
 * The binding gesture's receipt. Every existing canvas can be a session's work.
 * Legacy `no-genre` stays in the union for TypeScript compatibility but is no
 * longer returned: binding is not a genre capability grant.
 */
export type BoardBindResult =
  | { readonly ok: true; readonly canvasId: string | null }
  | { readonly ok: false; readonly error: CanvasError | 'no-genre' }

/* --------------------------------------------------------- manuscripts (wire) */

/** Read one manuscript: its metadata and its body. */
export interface ManuscriptReadRequest {
  readonly canvasId: string
  readonly manuscriptId: string
}

/** A manuscript read either returns both halves, or one shared code. */
export type ManuscriptReadOutcome =
  | { readonly ok: true; readonly manuscript: BoardManuscript; readonly body: string }
  | { readonly ok: false; readonly error: CanvasError }

/**
 * Write one manuscript's body — the one verb for create and rewrite. Without a
 * `manuscriptId` it creates (a title is then required); with one it rewrites,
 * and `baseVersion` must equal the manuscript's current version or the write
 * is refused as `stale` (the answer carries the current version). `sources`,
 * when present, replaces both lists; absent leaves them alone.
 */
export interface ManuscriptWriteRequest {
  readonly canvasId: string
  readonly manuscriptId?: string | undefined
  readonly title?: string | undefined
  readonly body: string
  readonly baseVersion?: number | undefined
  readonly sources?: { readonly used?: readonly string[]; readonly unused?: readonly string[] } | undefined
  /** 「转为成稿」: the card the new manuscript starts from (create only). */
  readonly fromCardId?: string | undefined
}

/** A manuscript write: the fresh board and the written manuscript, or a code (plus the version a stale write lost to). */
export type ManuscriptWriteResult =
  | ({ readonly ok: true; readonly manuscript: BoardManuscript } & BoardReadResult)
  | { readonly ok: false; readonly error: CanvasError; readonly currentVersion?: number | undefined }

/** Rename a manuscript or move it between writing and final (no body change, no version bump). */
export interface ManuscriptPatchRequest {
  readonly canvasId: string
  readonly manuscriptId: string
  readonly title?: string | undefined
  readonly status?: ManuscriptStatus | undefined
}

/** Delete one manuscript for good: its metadata and every body file. Operator-only. */
export interface ManuscriptDeleteRequest {
  readonly canvasId: string
  readonly manuscriptId: string
}

/**
 * Save one manuscript into an attached workspace as `<title>.md`, its images
 * beside it in `<title>.assets/`. The path is remembered: the next save goes
 * to the same file, and when that file changed since (or a foreign file sits
 * where a first save would land), the save stops and says so unless
 * `overwrite` is set — the user confirms, the store never guesses.
 */
export interface ManuscriptExportRequest {
  readonly canvasId: string
  readonly manuscriptId: string
  /** One of the canvas's attached workspaces. */
  readonly workspace: string
  readonly overwrite?: boolean | undefined
}

/** Why a save stopped: a shared code, or `changed` (the remembered file was edited since the last save). */
export type ManuscriptExportError = CanvasError | 'changed'

/** A save's receipt: where it went, how many images came along, and how many could not. */
export type ManuscriptExportResult =
  | ({
    readonly ok: true
    readonly path: string
    readonly images: number
    readonly missingImages: number
  } & BoardReadResult)
  | { readonly ok: false; readonly error: ManuscriptExportError; readonly path?: string | undefined }
