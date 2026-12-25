/**
 * Room composer: the `conversation.composer` chain takeover for room
 * sessions. Replaces the official input bar while the selector holds (the
 * official bar is display:none underneath), so it owns the whole interaction:
 * a textarea (Enter sends, Shift+Enter newlines), a send button, and the
 * @ menu in two groups: this room's members (pure addressing — invitation
 * lives in the members tab) and other sessions (the host's session-reference
 * candidates; a pick inserts the host's own session chip, the mention the
 * room's agent asks for help through — see at-menu.ts). Addressing is the union of two
 * channels: leading `@name` tokens (the host's parseMentions grammar,
 * stripped from the dispatched text) and the mention menu's picks (a pick
 * records explicit addressing wherever the `@name` sits in the sentence —
 * the text is dispatched verbatim, the picks ride the postMessage request's
 * `targets`). Hand-typed mid-sentence mentions without a menu pick stay
 * prose: they address nobody. EVERY send — bare text included — routes
 * through room's own dispatch (the postMessage Remote; the host routes bare
 * text to the current coordinator), never through `inputActions.submit()`:
 * the machine's busy admission would enqueue behind a running coordinator
 * and serialize what the dispatch engine deliberately runs in parallel. A
 * structured rejection (unknown targets) shows as an inline error line.
 *
 * The DRAFT, though, lives in the session's official input machine: the
 * chain occupant's standard session kit (`useInput`/`inputActions`) is this
 * component's draft store, so the takeover and the display:none fallback
 * share one draft — text typed during the first-pull election window
 * carries over, drafts persist across navigation, and external draft
 * writers (quote-anything's 引用到当前会话) land here with zero
 * room-specific code. Reference chips in the machine (a quote, any trigger
 * source's pick) render as their own row above the textarea — label, click
 * to preview through the chip's source, × to remove — and the textarea holds
 * only the typed text around them; edits map back as detect-span
 * replacements, so typing never flattens a chip (draft-chips.ts). A host
 * without the machine's chip view or `insertText` keeps the old plain form:
 * chips project to their clipboard text and editing flattens them.
 *
 * Taking over the chain inherits the official bar's environment duties (the
 * member-channel rule, local-agent 84a2ed0): a pending interaction yields (the
 * selector declines while `owner.pendingInteraction` is set, so the priority-1
 * ApprovalPanel elects), and everything the hidden fallback tree carried is
 * re-homed INTO this component — the main agent's turn Stop (the send circle
 * swaps while `running`), the task capsule (RoomTaskCapsule), the main
 * agent's todo strip (RoomTodoStrip, the `todos` projection), the queued-
 * messages strip (RoomQueueStrip, the `inbox` projection), the session
 * stats row (RoomStatsLine below the card), and the main agent's model seat
 * (RoomModelPicker over the official per-session ModelDirectory — the seat
 * itself is single-owner and cannot be re-hosted, so the picker is our own
 * trigger on the same directory; a host without ui-model-selection gets no
 * picker).
 *
 * The task page's 「追问」 / 「＋ 新任务」 put a removable chip on the card
 * (「任务 N」 / 「新任务」, the shared RoomTaskTags store) and focus the
 * textarea; the next send carries it as postMessage's `task` and clears it.
 * Removing the chip leaves the filing to dsh.
 */
import { coordinatorMember, isCompactCommand, parseMentions } from '../journal.ts'
import {
  useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type ReactNode,
} from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: InboxState plus the `inbox` key merge into SessionProjectionMap.
import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { RoomComposerMatch, RoomComposerProps } from './slots.ts'
import { chipDetectIndex, draftSegments, freeText, planFreeEdit, type DraftChip } from './draft-chips.ts'
import { detectOffset, memberMention, otherRows, rankByMatch, sessionMention, sessionTitle, shortTime, type RoomMenuMember, type SessionCandidate } from './at-menu.ts'
import { memberColor } from './member-color.ts'
import { memberModeName, roomPresetOf, useMemberModeNames } from './member-mode.ts'
import { RoomStatsLine } from './RoomStatsLine.tsx'
import { RoomTaskCapsule } from './RoomTaskCapsule.tsx'
import { useRoomActivity } from './MemberActivity.tsx'
import { RoomTodoStrip } from './RoomTodoStrip.tsx'
import { RoomQueueStrip, type RoomQueueItem } from './RoomQueueStrip.tsx'
import { RoomQueueCapsules } from './RoomQueueCapsules.tsx'
import { queueCapsules } from './queue-capsules.ts'
import { RoomModelPicker } from './RoomModelPicker.tsx'
import { RoomVoice } from './RoomVoice.tsx'
import { IconMicrophone } from '@khorsheed/dsh-client-ui-voice-input/src/index.ts'
import { IconChevronDownOutlineMedium, IconChevronRightOutlineMedium, IconPaperclipOutlineMedium, IconSendOutlineRegular } from './icons.tsx'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import { RoomAttachments } from './RoomAttachments.tsx'
import { RoomRestartBanner } from './RoomRestart.tsx'
import type { InterruptedRound } from '../restart-continue.ts'
import css from './RoomComposer.module.css'
import { ConsentDock } from './RoomQuestionView.tsx'

const NO_TAGS = (): (() => void) => () => {}
const NO_VOICE_SUBSCRIBE = () => () => undefined
const NO_VOICE_REMOTE = () => undefined
const QUEUE_PREVIEW_CHARS = 200

/** The queue row's flat preview: attachment blocks dropped, the rest joined and whitespace-collapsed, 200 chars max (the official QueueDock's rule). */
function previewOf(content: InboxState['next-turn'][number]['content']): string {
  const flat = content
    .filter(block => block.type !== 'image' && block.type !== 'file')
    .map(block => (block.type === 'text' ? block.text : `[${block.type}]`))
    .join(' ').replace(/\s+/g, ' ').trim()
  const chars = Array.from(flat)
  return chars.length > QUEUE_PREVIEW_CHARS ? `${chars.slice(0, QUEUE_PREVIEW_CHARS).join('')}…` : flat
}

/** The slash commands the room understands: `/compact` (the coordinator, or the @-addressed member). */
const SLASH_COMMANDS = ['compact'] as const

/**
 * A command being typed: the draft is a lone `/word` (after any @ mentions)
 * that prefixes a command name without being it.
 * @param draft - the composer text.
 * @returns the matching command names.
 */
export function slashCommandsFor(draft: string): readonly string[] {
  const match = /^(?:@\S+\s+)*\/([a-z]*)$/.exec(draft.trim())
  if (match === null) return []
  return SLASH_COMMANDS.filter(name => name.startsWith(match[1]!) && name !== match[1])
}

/** One @ menu row: a member of this room, or another session. */
type AtRow =
  | { readonly kind: 'member'; readonly member: { readonly name: string; readonly kind: string; readonly provider?: string } }
  | { readonly kind: 'session'; readonly candidate: SessionCandidate }
  | { readonly kind: 'roomMember'; readonly candidate: SessionCandidate; readonly member: RoomMenuMember; readonly nested?: true }

interface ActiveMention {
  /** The partial name after the trailing `@`. */
  readonly query: string
  /** Offset of the trailing `@` in the draft. */
  readonly start: number
}

/**
 * Detect an active mention being typed: the text before the caret ends with
 * `@partial` whose `@` follows the line start or whitespace — a mid-sentence
 * mention completes as happily as a leading one. `\S` covers CJK member
 * names (K酱). A menu pick of one of these candidates is explicit addressing
 * even though the host's parseMentions reads only leading tokens.
 */
function detectMention(draft: string, caret: number): ActiveMention | null {
  const head = draft.slice(0, caret)
  const match = /(?:^|\s)@(\S*)$/.exec(head)
  if (match === null) return null
  return { query: match[1]!, start: caret - match[1]!.length - 1 }
}

/**
 * Pure composer-chain selector: elect exactly the cached-room sessions.
 * Pending interactions (questions/approvals) belong to the official
 * ApprovalPanel — a chain entry at priority 1. Election runs ascending, so
 * this -10 entry would shadow it: decline and let the interaction render
 * (the member-channel rule, local-agent 84a2ed0). A cache miss declines too —
 * the freshly opened room shows the official bar for the first pull's
 * duration (accepted, see room-store.ts).
 * @param owner - the composer chain currency dispatched by ConversationRoot.
 * @param isRoomCached - the room store's cache probe (injected: the selector
 *   must stay a pure function of the owner props plus stable state reads).
 * @returns the room match, or null to pass the election down the chain.
 */
/** Key prefix of the room's own pending interactions (its question/approval cards). */
const ROOM_INTERACTION_PREFIX = 'room:'

/**
 * The pending-interaction key a room card publishes under.
 * @param kind - question or approval.
 * @param id - the card id.
 * @returns the key (prefixed, so the composer selector can tell it apart).
 */
export function roomInteractionKey(kind: string, id: string): string {
  return `${ROOM_INTERACTION_PREFIX}${kind}:${id}`
}

export function selectRoomComposer(
  owner: ComposerChainProps,
  isRoomCached: (sessionId: SessionId) => boolean,
): RoomComposerMatch | null {
  // The room's own waiting cards ride the pending channel only for the
  // session list (roomInteractionKey): they never hand the composer away.
  if (owner.pendingInteraction !== undefined && (owner.pendingInteraction as { key?: string }).key?.startsWith(ROOM_INTERACTION_PREFIX) !== true) return null
  const sessionId = owner.sessionId ?? owner.session?.sessionId
  return sessionId !== undefined && isRoomCached(sessionId) ? { room: true } : null
}

/** The chip-mode slice of the input action face (newer hosts), mirrored. */
interface ChipEditActions {
  captureInsertion(): { readonly start: number; readonly end: number; readonly draftRev: number }
  insertText(text: string, span: { readonly start: number; readonly end: number; readonly draftRev: number }): boolean
}

const NO_CHIPS: readonly DraftChip[] = []
const NO_IDS: readonly string[] = []
const NO_UPLOADS: Readonly<Record<string, { readonly status: string }>> = {}
const NO_UPLOAD_STORE = { subscribe: (): (() => void) => () => {}, getSnapshot: () => NO_UPLOADS }

/** The input machine's attachment edits (absent on an older kit: no attachments). */
interface AttachmentActions {
  addAttachments?: (ids: readonly string[]) => boolean
  removeAttachment?: (id: string) => unknown
  pruneAttachments?: (ids: readonly string[]) => void
}

/** The room composer takeover component. */
export function RoomComposer({
  sessionId, roomStore, consent, submit, stop, openTasks, taskTags, openPlanSession, restartRounds,
  roomCwd, invite, listProviders, browseDirectory, listDirectory, workspaceList, modelSurface, renderHarnessModelPicker,
  modelDirectory, renderMemberConfiguration, renderMemberInbox, renderMemberTools, stopMember, openReference, listSessions, insertSessionReference, useSession, useSessions, useProjection, useInput, inputActions, modeNames, t,
  voice,
  attachments: attachmentFace, setCoordinator, runCommand, memberActivity, controlMemberQueue, updateDelivery, updateNativeQueue, useBusyEnter,
}: RoomComposerProps): ReactNode {
  const busyEnter = useBusyEnter(snapshot => snapshot)
  const [coordinatorMenu, setCoordinatorMenu] = useState(false)
  // Voice mode is opt-in per composer, and only while the host's speech
  // Remote exists (watched, so enabling the bundle later still lands).
  const [voiceMode, setVoiceMode] = useState(false)
  const speechRemote = useSyncExternalStore(voice?.subscribe ?? NO_VOICE_SUBSCRIBE, voice?.remote ?? NO_VOICE_REMOTE)
  const state = useSyncExternalStore(roomStore.subscribe, () => roomStore.getCached(sessionId))
  const roomPreset = useSessions(sessions => roomPresetOf(sessions.byId[sessionId]))
  const modeNameById = useMemberModeNames(modeNames, sessionId)
  // Members' background work: the 「后台 N」 capsule and its tray (nothing without the family's read).
  const activity = useRoomActivity(memberActivity, state)
  const tag = useSyncExternalStore(taskTags?.subscribe ?? NO_TAGS, () => taskTags?.get(sessionId))
  // The draft is the session's official input machine (the module header):
  // shared with the hidden fallback bar, persistent across navigation, and
  // writable by external drafters (quote) with zero room-specific code.
  const draft = useInput(input => input.draft)
  // The machine's chips (absent before the occurrence view shipped) and the
  // span-guarded text edit (absent on older faces): both present = chip mode.
  const occurrences = useInput(input => (input as { occurrences?: readonly DraftChip[] }).occurrences)
  const chipEdit = inputActions as Partial<ChipEditActions>
  const chipMode = occurrences !== undefined && occurrences.length > 0
    && chipEdit.insertText !== undefined && chipEdit.captureInsertion !== undefined
  const chips = chipMode ? occurrences : NO_CHIPS
  // What the textarea shows: the typed text around the chips.
  const value = chipMode ? freeText(draft, chips) : draft
  const [busy, setBusy] = useState(false)
  // Draft attachments: ids live on the session's input machine (beside the
  // draft text, surviving navigation like it); the drafts and their uploads
  // are the official conversation service's (RoomAttachmentsFace).
  const attachmentActions = inputActions as unknown as AttachmentActions
  const attachable = attachmentFace !== undefined && attachmentActions.addAttachments !== undefined
  const attachmentIds = useInput(input => (input as { attachmentIds?: readonly string[] }).attachmentIds) ?? NO_IDS
  const drafts = attachable && attachmentIds.length > 0 ? attachmentFace.resolve(attachmentIds) : []
  const uploads = useSyncExternalStore(attachmentFace?.uploads.subscribe ?? NO_UPLOAD_STORE.subscribe, attachmentFace?.uploads.getSnapshot ?? NO_UPLOAD_STORE.getSnapshot)
  const uploadsPending = drafts.some(draft => draft.kind === 'file' && uploads[draft.id]?.status !== 'ready')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [mention, setMention] = useState<(ActiveMention & { index: number }) | null>(null)
  /** Menu-picked addressees: a pick is explicit addressing wherever the
      `@name` sits (see the module header); cleared with the draft on send. */
  const [picked, setPicked] = useState<readonly string[]>([])
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  // IME composition (the official ui-primitives observeComposition rule):
  // Enter while composing, or the one that closes a composition (Safari
  // fires compositionend before its keydown), commits the candidate — it
  // never sends. keyCode 229 covers engines without isComposing.
  const composing = useRef(false)
  const justComposed = useRef(false)
  const members = state?.members ?? []
  // The other-sessions group: the host's candidates for the open query (the
  // recent list plus the query's own lookup, merged). A room starts folded;
  // its arrow (or →) shows its members, and a typed query matches members by name.
  const [sessionPool, setSessionPool] = useState<readonly SessionCandidate[]>([])
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const toggleRoom = (id: string, open?: boolean): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (open ?? !next.has(id)) next.add(id)
      else next.delete(id)
      return next
    })
  }
  const query = mention?.query
  // The injected face is rebuilt on every render (and the room re-renders
  // every second while anything runs): read it through a ref so only a new
  // query cancels the lookup — keyed on the function, no lookup ever finished.
  const listRef = useRef(listSessions)
  listRef.current = listSessions
  const canList = listSessions !== undefined
  useEffect(() => {
    const list = listRef.current
    if (query === undefined || list === undefined) return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      list(query, abort.signal).then((found) => { if (!abort.signal.aborted) setSessionPool(found) }).catch(() => {})
    }, query === '' ? 0 : 120)
    return () => { clearTimeout(timer); abort.abort() }
  }, [query, canList])
  // Outside sessions kept on the member list sit in the members group.
  const linked = state?.linked ?? []
  const excluded = new Set([
    sessionId as string, ...linked.map(entry => entry.sessionId),
    ...members.flatMap(member => member.childSessionId === undefined ? [] : [member.childSessionId as string]),
  ])
  const memberRows: readonly AtRow[] = mention === null ? [] : [
    ...rankByMatch(mention.query, members, member => member.name).map(member => ({ kind: 'member' as const, member })),
    ...rankByMatch(mention.query, linked, entry => entry.title)
      .map(entry => ({ kind: 'session' as const, candidate: { sessionId: entry.sessionId, label: entry.title, mention: sessionMention(entry.sessionId, entry.title), linked: true } })),
  ]
  const others = mention === null ? [] : otherRows(mention.query, sessionPool, excluded, expanded)
  const candidates: readonly AtRow[] = [...memberRows, ...others]
  // The inherited environment state: the room's own main-agent turn flag
  // (drives the Send/Stop swap) and the still-queued inbox rows (the official
  // queue dock's data, re-homed with the host's edit/remove/steer actions, from the `inbox`
  // projection).
  const nativeRunning = useSession(snapshot => snapshot.running) ?? false
  const coordinator = state === undefined ? undefined : coordinatorMember(state)
  const coordinatorMode = coordinator === undefined ? undefined : memberModeName(coordinator, roomPreset, modeNameById)
  const external = coordinator?.kind === 'cli'
  const modelSnapshot = useSyncExternalStore(
    fn => modelDirectory?.store.subscribe(fn) ?? (() => undefined),
    () => modelDirectory?.store.getSnapshot(),
  )
  // The preview's model hint follows who actually answers: an external CLI
  // coordinator uses its own provider, not the main agent's model seat.
  const voiceModelName = external ? coordinator.provider : modelSnapshot?.current?.model
  // Voice preview sends are bare messages to the current coordinator, never
  // through the input machine's submit (same rule as the keyboard send).
  const sendVoice = async (text: string): Promise<string | null> => {
    const outcome = await submit(sessionId, text)
    return outcome.ok ? null : outcome.message
  }
  const running = external ? state?.runs.some(run => run.member === coordinator.name && run.state === 'running') ?? false : nativeRunning
  const inbox = useProjection('inbox') as unknown as InboxState | undefined
  const queued: readonly RoomQueueItem[] = (inbox?.['next-turn'] ?? [])
    .map(row => ({
      id: String(row.id),
      preview: previewOf(row.content),
      editable: row.content.every(block => block.type === 'text'),
      canSteer: nativeRunning,
      steerHint: t('queue.steer.notRunning'),
      ...updateNativeQueue === undefined ? {} : { update: async (action: Parameters<NonNullable<typeof updateNativeQueue>>[1]) => {
        const failure = await updateNativeQueue(row.id, action)
        void roomStore.refresh(sessionId)
        return failure
      } },
    }))
  const canSteerMember = (name: string): boolean => {
    const member = members.find(entry => entry.name === name)
    if (member === undefined) return false
    if (member.kind === 'main-agent') return nativeRunning
    return state?.executions?.some(execution => execution.memberId === member.id && execution.state === 'running' && execution.steerCapability === 'available') ?? false
  }

  // The coordinator switch: any other member may take the role, but not
  // while work is in flight — the host refuses a handover while the
  // coordinator runs or anything is queued (coordinator-busy). The menu
  // still opens (a dead trigger reads as a bug): it says why and greys the
  // other members out, instead of failing on pick.
  const switchable = setCoordinator !== undefined && (state?.members.length ?? 0) > 1
  const busyMembers = new Set((state?.runs ?? []).filter(run => run.state === 'running').map(run => run.member))
  const handoffBlocked = running || busyMembers.size > 0
    || (state?.deliveries ?? []).some(row => row.status === 'queued' || row.status === 'running')
  const coordinatorItems: readonly MenuEntry[] = [
    { type: 'label', id: 'coordinator-switch', text: t('coordinator.switchTitle') },
    ...handoffBlocked ? [{ type: 'label' as const, id: 'coordinator-busy', text: t('coordinator.switchBusy') }] : [],
    ...(state?.members ?? []).flatMap((member): MenuEntry[] => member.id === undefined ? [] : [{
      id: member.id,
      label: (
        <span className={css.coordinatorOption}>
          <span>{member.name}</span>
          <span className={css.coordinatorOptionMeta}>{[member.role, member.kind === 'main-agent' ? t('member.kind.main') : member.provider].filter(Boolean).join(' · ')}</span>
        </span>
      ),
      icon: <span className={css.coordinatorOptionDot} style={{ '--member-color': memberColor(member.name) } as CSSProperties} aria-hidden />,
      disabled: handoffBlocked || busyMembers.has(member.name),
    }]),
  ]

  const coordinatorQueue: readonly RoomQueueItem[] = (state?.deliveries ?? [])
    .filter(row => row.origin === 'human' && row.status === 'queued')
    .map(row => ({
      id: row.id,
      preview: row.preview ?? row.text,
      canSteer: canSteerMember(members.find(member => member.id === row.memberId)?.name ?? ''),
      ...updateDelivery === undefined ? {} : { update: async (action: Parameters<NonNullable<typeof updateDelivery>>[2]) => {
        const failure = await updateDelivery(row.dispatchSeq, row.memberId, action)
        void roomStore.refresh(sessionId)
        return failure
      } },
    }))
  const queueItems = [...external ? [] : queued, ...coordinatorQueue]
  const canSteerQueue = !busy && draft.trim() === '' && attachmentIds.length === 0 && queueItems.some(item => item.canSteer === true && item.update !== undefined)
  const capsules = queueCapsules(state).filter(capsule => capsule.kind === 'paused')
  const deliveryFor = (accelerated: boolean): 'queue' | 'steer' => {
    if (isCompactCommand(draft.trim())) return 'queue'
    const addressed = [...new Set([...parseMentions(draft).targets, ...picked])]
    const targets = addressed.length === 0 && coordinator !== undefined ? [coordinator.name] : addressed
    if (!targets.some(canSteerMember)) return 'queue'
    return accelerated ? (busyEnter === 'queue' ? 'steer' : 'queue') : busyEnter
  }
  const steerQueue = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      for (const item of queueItems) {
        if (item.update === undefined || item.canSteer !== true) continue
        const failure = await item.update({ kind: 'steer' })
        if (failure !== undefined) { setError(failure); break }
      }
    } finally {
      setBusy(false)
    }
  }

  const resize = (area: HTMLTextAreaElement): void => {
    area.style.height = 'auto'
    area.style.height = `${area.scrollHeight}px`
  }

  // A new tag (the task page's 追问 / 新任务) hands the textarea focus.
  useEffect(() => {
    if (tag !== undefined) areaRef.current?.focus()
  }, [tag?.revision])

  // External draft writes (a quote insertion, the election window's
  // carry-over) never fire onChange — keep the height in sync with the draft.
  useEffect(() => {
    if (areaRef.current !== null) resize(areaRef.current)
  }, [draft])

  // Write the textarea's text back: chip mode maps the change onto the
  // machine as span edits (each against the then-current revision, last
  // first), so the chips survive; otherwise the whole draft is replaced.
  const writeText = (next: string): void => {
    if (!chipMode) {
      inputActions.setDraft(next)
      return
    }
    for (const edit of planFreeEdit(draft, chips, next)) {
      const draftRev = chipEdit.captureInsertion!().draftRev
      if (!chipEdit.insertText!(edit.text, { start: edit.start, end: edit.end, draftRev })) return
    }
  }

  // Remove one chip: delete its single detect placeholder.
  const removeChip = (k: number): void => {
    const start = chipDetectIndex(draft, chips, k)
    chipEdit.insertText?.('', { start, end: start + 1, draftRev: chipEdit.captureInsertion!().draftRev })
    areaRef.current?.focus()
  }

  const onChange = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    const next = event.target.value
    writeText(next)
    resize(event.target)
    const active = detectMention(next, event.target.selectionStart ?? next.length)
    setMention(active === null ? null : { ...active, index: 0 })
  }

  // A session pick: the host's own session chip replaces the typed `@query`
  // (detect coordinates: the chips before it each fold to one placeholder);
  // a host without the insertion seam gets the mention as text.
  const applySession = (candidate: SessionCandidate): void => {
    setExpanded(new Set())
    if (mention === null) return
    const caret = areaRef.current?.selectionStart ?? value.length
    setMention(null)
    if (insertSessionReference !== undefined && chipEdit.captureInsertion !== undefined) {
      const segments = chipMode ? draftSegments(draft, chips) : [value]
      const span = { start: detectOffset(segments, mention.start), end: detectOffset(segments, caret), draftRev: chipEdit.captureInsertion().draftRev }
      if (insertSessionReference(candidate, span)) {
        requestAnimationFrame(() => areaRef.current?.focus())
        return
      }
    }
    writeText(`${value.slice(0, mention.start)}${candidate.mention} ${value.slice(caret)}`)
  }
  const pick = (row: AtRow): void => {
    if (row.kind === 'member') applyMention(row.member.name)
    else if (row.kind === 'session') applySession(row.candidate)
    else {
      // A room's member: the room's own chip under a 「成员（房间）」 label.
      const named = memberMention(row.candidate, row.member)
      applySession({ ...row.candidate, mention: named.mention, displayTitle: named.label })
    }
  }

  const applyMention = (name: string): void => {
    if (mention === null) return
    const caret = areaRef.current?.selectionStart ?? value.length
    const next = `${value.slice(0, mention.start)}@${name} ${value.slice(caret)}`
    writeText(next)
    setMention(null)
    setPicked(picked.includes(name) ? picked : [...picked, name])
    // The machine tracks no caret: restore it behind the spliced pick once
    // the store round-trip has re-rendered the textarea.
    const restored = mention.start + name.length + 2
    requestAnimationFrame(() => areaRef.current?.setSelectionRange(restored, restored))
  }

  /** Add picked, pasted, or dropped files as drafts on this session. */
  const addFiles = (files: readonly File[]): void => {
    if (!attachable || files.length === 0) return
    try {
      const created = attachmentFace.create(sessionId, files)
      if (attachmentActions.addAttachments?.(created.map(entry => entry.id)) !== true) {
        for (const entry of created) attachmentFace.release(entry.id)
        setError(t('composer.error.generic'))
        return
      }
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error && caught.name === 'UnsupportedImageMediaTypeError' ? t('attach.unsupported') : caught instanceof Error ? caught.message : String(caught))
    }
  }
  const removeAttachment = (id: string): void => {
    // The machine's removal answers nothing on current kits: drop the id, then the draft.
    attachmentActions.removeAttachment?.(id)
    attachmentFace?.release(id)
  }
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = [...event.clipboardData.files]
    if (!attachable || files.length === 0) return
    event.preventDefault()
    addFiles(files)
  }
  // Drag-and-drop is the official composer's: the hidden official bar keeps
  // its document-level drop listener and overlay, and adds dropped files to
  // this same input machine (the drafts render in the rail above). Taking a
  // drop here added it twice; stopping it left that overlay stuck over the
  // page (it saw the drag enter but never the drop).

  // The oldest question a member's round is waiting on (shown inline in its card).
  const waitingAsk = state?.askLog?.find(ask => ask.state === 'pending' && ask.runId !== undefined)
  // Members whose latest room round a host restart cut off (the shared rule,
  // ../restart-continue.ts, that the room's own auto-continue runs on), and a
  // goal the restart paused: the banner's 全部继续 / 停止 (restart-recovery
  // consolidation). An older host without the Remotes: the continue message.
  const restartAction = async (action: 'continue' | 'stop', rounds: readonly InterruptedRound[], goal: boolean): Promise<void> => {
    if (busy || (rounds.length === 0 && !goal)) return
    setBusy(true)
    setError(null)
    try {
      const runIds = rounds.flatMap(round => round.runId === undefined ? [] : [round.runId])
      const outcome = restartRounds !== undefined ? await restartRounds[action](runIds, goal)
        : action === 'stop' || rounds.length === 0 ? { ok: true as const }
          : runIds.length === 0 ? await submit(sessionId, t('composer.continueText'), rounds.map(round => round.member))
            : await submit(sessionId, t('composer.continueText'), rounds.map(round => round.member), undefined, undefined, runIds)
      if (!outcome.ok) setError(outcome.message)
    } finally {
      setBusy(false)
    }
  }

  const send = async (delivery: 'queue' | 'steer' = 'queue'): Promise<void> => {
    const text = draft.trim()
    const ids = attachable ? attachmentIds : NO_IDS
    if ((text === '' && ids.length === 0) || busy || uploadsPending) return
    setBusy(true)
    setError(null)
    try {
      // `/compact` while the room's own agent coordinates is the host's own
      // command (a CLI coordinator or an @-picked member compacts through the
      // room, which runs the member's compaction round instead).
      if (!external && picked.length === 0 && isCompactCommand(text) && ids.length === 0 && runCommand !== undefined) {
        const failure = await runCommand(sessionId, text)
        if (failure !== null) {
          setError(failure)
          return
        }
        inputActions.setDraft('')
        return
      }
      // Two-argument form while nothing was menu-picked: the injected face's
      // third parameter is the pick channel only.
      const wire = ids.length === 0 ? undefined : await attachmentFace!.serialize(ids)
      const outcome = delivery === 'steer'
        ? await submit(sessionId, text, picked, tag?.task, wire, undefined, 'steer')
        : wire !== undefined
          ? await submit(sessionId, text, picked, tag?.task, wire)
          : tag !== undefined
            ? await submit(sessionId, text, picked, tag.task)
            : picked.length > 0
              ? await submit(sessionId, text, picked)
              : await submit(sessionId, text)
      if (!outcome.ok) {
        setError(outcome.message)
        return
      }
      if (ids.length > 0) {
        attachmentActions.pruneAttachments?.([])
        for (const id of ids) attachmentFace!.release(id)
      }
      inputActions.setDraft('')
      // Persist the cleared draft when the host's kit exposes the flush (the
      // send bypasses the machine's own submit, which would do it).
      const flushDraft = (inputActions as { persistDraft?: () => void }).persistDraft
      flushDraft?.()
      setMention(null)
      setPicked([])
      taskTags?.set(sessionId, undefined)
    } catch {
      setError(t('composer.error.generic'))
    } finally {
      setBusy(false)
    }
  }

  const commands = mention === null ? slashCommandsFor(draft) : []
  /** Who the command addresses: the @-mentioned member, else the coordinator. */
  const commandTarget = commands.length === 0 ? undefined : /^@(\S+)\s/.exec(draft.trim())?.[1]
  const completeCommand = (name: string): void => { inputActions.setDraft(draft.replace(/\/[a-z]*\s*$/, `/${name}`)) }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // oxlint-disable-next-line typescript/no-deprecated -- IME 229 covers engines without isComposing.
    const ime = composing.current || justComposed.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
    justComposed.current = false
    if (ime) return
    if (mention !== null) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setMention(null)
        return
      }
      if (candidates.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          setMention({ ...mention, index: (mention.index + 1) % candidates.length })
          return
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          setMention({ ...mention, index: (mention.index + candidates.length - 1) % candidates.length })
          return
        }
        const active = candidates[mention.index]!
        if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && active.kind !== 'member' && (active.kind === 'roomMember' || active.candidate.room === true)) {
          event.preventDefault()
          toggleRoom(active.candidate.sessionId, event.key === 'ArrowRight')
          if (event.key === 'ArrowLeft' && active.kind === 'roomMember') {
            setMention({ ...mention, index: candidates.findIndex(row => row.kind === 'session' && row.candidate.sessionId === active.candidate.sessionId) })
          }
          return
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault()
          pick(active)
          return
        }
      }
    }
    if (commands.length > 0 && (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey))) {
      event.preventDefault()
      completeCommand(commands[0]!)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      const accelerated = event.metaKey || event.ctrlKey
      if (accelerated && canSteerQueue) void steerQueue()
      else void send(deliveryFor(accelerated))
    }
  }

  return (
    <div className={css.root}>
      {/* The dock's slot seat is hidden with the official fallback, so the
          takeover renders the dock's surfaces itself, on the same card-width
          column axis: the main agent's todo strip (the official TodoPanel's
          seat), the task capsule, and the queued-messages strip (the
          official QueueDock's text rows and edit/remove/steer actions). */}
      <div className={css.dock}>
        {consent && <ConsentDock consent={consent} t={t} />}
        {!external && <RoomTodoStrip useProjection={useProjection} t={t} />}
        {state !== undefined && <RoomTaskCapsule
          state={state}
          openTasks={openTasks}
          openPlanSession={openPlanSession}
          roomCwd={roomCwd}
          invite={invite}
          listProviders={(_, machineId) => listProviders(sessionId, machineId)}
          browseDirectory={browseDirectory}
          listDirectory={listDirectory}
          workspaceList={workspaceList}
          modelSurface={modelSurface}
          renderHarnessModelPicker={renderHarnessModelPicker}
          // A member waiting on a question inside its round: the block may be
          // scrolled far up a long reply — its capsule brings it back.
          background={memberActivity === undefined || openPlanSession === undefined ? undefined : {
            ...activity,
            jump: (item, expand) => {
              memberActivity.reveals.request(item.id, expand)
              openPlanSession(item.childSessionId)
            },
          }}
          extra={<RoomQueueCapsules
            capsules={capsules}
            resume={controlMemberQueue === undefined ? undefined : async (capsule) => {
              if (capsule.kind !== 'paused' || capsule.childSessionId === undefined) return undefined
              const failure = await controlMemberQueue(capsule.childSessionId, 'resume')
              if (failure !== undefined) setError(failure)
              void roomStore.refresh(sessionId)
              return failure
            }}
            openSession={openPlanSession}
            t={t}
          />}
          waiting={waitingAsk === undefined ? undefined : {
            member: waitingAsk.member,
            jump: () => {
              const target = document.querySelector(`[data-ask-id="${CSS.escape(waitingAsk.id)}"]`)
              target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
              target?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true })
            },
          }}
          t={t}
        />}
        <RoomQueueStrip
          items={queueItems}
          t={t}
        />
        {/* The one place the room asks the human after a host restart:
            only the rounds it did not continue on its own (重启后自动继续 off,
            a guard, an earlier restart) — 全部继续 or 停止. */}
        <RoomRestartBanner
          state={state}
          busy={busy}
          onContinue={(rounds, goal) => { void restartAction('continue', rounds, goal) }}
          {...restartRounds === undefined ? {} : { onStop: (rounds: readonly InterruptedRound[], goal: boolean) => { void restartAction('stop', rounds, goal) } }}
          t={t}
        />
      </div>
      {error !== null && <div className={css.error} role="alert">{error}</div>}
      {external && coordinator.childSessionId !== undefined && renderMemberInbox?.(coordinator.childSessionId)}
      <div className={css.card}>
        {/* Who a bare message goes to: the coordinator's name in its member
            colour — and the switch to hand that role over (the host's menu). */}
        <Menu
          open={coordinatorMenu}
          side="top"
          align="start"
          items={coordinatorItems}
          selectedId={coordinator?.id}
          onSelect={(id) => {
            setCoordinatorMenu(false)
            if (id === coordinator?.id || setCoordinator === undefined || state === undefined) return
            void setCoordinator(id, state.coordinator?.revision ?? 0).then((outcome) => { if (!outcome.ok) setError(outcome.message) })
          }}
          onClose={() => { setCoordinatorMenu(false) }}
          anchor={(
            <button
              type="button"
              className={css.coordinator}
              style={{ '--member-color': memberColor(coordinator?.name ?? 'dsh') } as CSSProperties}
              disabled={!switchable}
              aria-haspopup="menu"
              aria-expanded={coordinatorMenu}
              onClick={() => { setCoordinatorMenu(open => !open) }}
            >
              <span className={css.coordinatorDot} aria-hidden />
              <span className={css.coordinatorName}>{coordinator?.name ?? 'dsh'}</span>
              <span>· {t('coordinator.label')} · {external ? coordinator.provider : 'DSH'}{coordinatorMode !== undefined && <> · {coordinatorMode}</>}</span>
              {switchable && <IconChevronDownOutlineMedium className={css.coordinatorChevron} />}
            </button>
          )}
        />
        {commands.length > 0 && (
          <ul className={`${css.menu} ${css.commandMenu}`} role="listbox" aria-label={t('composer.command.title')}>
            <li><div className={css.menuGroup}>{t('composer.command.title')}</div></li>
            {commands.map(name => (
              <li key={name}>
                <button
                  type="button"
                  role="option"
                  aria-selected="true"
                  className={css.itemActive}
                  onMouseDown={(event) => { event.preventDefault(); completeCommand(name) }}
                >
                  <svg className={css.commandIcon} viewBox="0 0 16 16" width="16" height="16" aria-hidden>
                    <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="28 10" strokeLinecap="round" />
                  </svg>
                  <span className={css.commandLabel}>{t('composer.command.compact')}</span>
                  <span className={css.commandName}>{name}</span>
                  <span className={css.commandHint}>
                    {commandTarget === undefined ? t('composer.command.compact.hint') : t('composer.command.compact.member', { name: commandTarget })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {mention !== null && candidates.length > 0 && (
          <ul className={css.menu} role="listbox" aria-label={t('composer.at.label')}>
            {candidates.map((row, index) => (
              <li key={row.kind === 'member' ? `m:${row.member.name}` : row.kind === 'session' ? `s:${row.candidate.sessionId}` : `r:${row.candidate.sessionId}:${row.member.name}`}>
                {index === 0 && memberRows.length > 0 && others.length > 0 && <div className={css.menuGroup}>{t('composer.at.members')}</div>}
                {index === memberRows.length && (
                  <div className={css.menuGroup}>{t(mention.query === '' ? 'composer.at.recent' : 'composer.at.sessions')}</div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={index === mention.index}
                  className={index === mention.index ? css.itemActive : css.item}
                  data-kid={row.kind === 'roomMember' && row.nested === true ? '' : undefined}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    pick(row)
                  }}
                >
                  {row.kind === 'roomMember'
                    ? <>
                        <span className={css.dot} style={{ background: memberColor(row.member.name) }} aria-hidden />
                        <span className={css.itemText}>
                          {row.member.name}
                          {row.nested !== true && <span className={css.itemContext}> · {sessionTitle(row.candidate)}</span>}
                        </span>
                        <span className={css.hint}>
                          {row.member.kind === 'main-agent' ? t('member.kind.main') : row.member.provider ?? ''}
                        </span>
                      </>
                    : row.kind === 'member'
                    ? <>
                        <span className={css.dot} style={{ background: memberColor(row.member.name) }} aria-hidden />
                        <span className={css.itemText}>{row.member.name}</span>
                        <span className={css.hint}>
                          {row.member.kind === 'main-agent' ? t('member.kind.main') : row.member.provider ?? ''}
                        </span>
                      </>
                    : <>
                        <span className={css.sessionMark} aria-hidden>@</span>
                        <span className={css.itemText}>{sessionTitle(row.candidate)}</span>
                        {row.candidate.room === true && (row.candidate.members?.length ?? 0) > 0 && (
                          <span
                            role="button"
                            tabIndex={-1}
                            className={css.expand}
                            data-open={expanded.has(row.candidate.sessionId) ? '' : undefined}
                            aria-label={t(expanded.has(row.candidate.sessionId) ? 'composer.at.collapse' : 'composer.at.expand')}
                            onMouseDown={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              toggleRoom(row.candidate.sessionId)
                            }}
                          ><IconChevronRightOutlineMedium size={14} /></span>
                        )}
                        <span className={css.hint}>
                          {row.candidate.linked === true
                            ? t('team.external.linked')
                            : row.candidate.room === true
                            ? t('composer.at.room')
                            : row.candidate.createdAt === undefined ? t('composer.at.session') : t('composer.at.sessionAt', { time: shortTime(row.candidate.createdAt, Date.now()) })}
                        </span>
                      </>}
                </button>
              </li>
            ))}
            {mention.query === '' && others.length > 0 && <li className={css.menuMore}>{t('composer.at.more')}</li>}
          </ul>
        )}
        {tag !== undefined && (
          <div className={css.tagRow}>
            <span className={css.tag} data-new={tag.task === 'new' ? '' : undefined}>
              {tag.label}
              <button
                type="button"
                className={css.tagRemove}
                aria-label={t('job.tagRemove')}
                title={t('job.tagRemove')}
                onClick={() => { taskTags?.set(sessionId, undefined) }}
              >✕</button>
            </span>
          </div>
        )}
        {chips.length > 0 && (
          <div className={css.chipRow}>
            {chips.map((chip, k) => (
              <span key={chip.occurrenceId} className={css.chip}>
                <button
                  type="button"
                  className={css.chipLabel}
                  title={chip.label}
                  onClick={() => { openReference?.(chip.source, chip.ref) }}
                >
                  <span aria-hidden className={css.chipAt}>@</span>
                  <span className={css.chipText}>{chip.label}</span>
                </button>
                <button
                  type="button"
                  className={css.tagRemove}
                  aria-label={t('composer.chipRemove', { label: chip.label })}
                  title={t('composer.chipRemove', { label: chip.label })}
                  onMouseDown={(event) => { event.preventDefault() }}
                  onClick={() => { removeChip(k) }}
                >✕</button>
              </span>
            ))}
          </div>
        )}
        {attachable && (
          <RoomAttachments attachments={drafts} face={attachmentFace} onRemove={removeAttachment} onRetry={(id) => { attachmentFace.retry(sessionId, id) }} t={t} />
        )}
        {voiceMode && speechRemote !== undefined ? (
          <RoomVoice
            speech={speechRemote}
            coordinatorName={coordinator?.name ?? 'dsh'}
            modelName={voiceModelName}
            modelPicker={!external && modelDirectory !== undefined ? <RoomModelPicker directory={modelDirectory} onError={setError} t={t} /> : null}
            onExit={() => { setVoiceMode(false) }}
            onSend={sendVoice}
            t={t}
          />
        ) : (
        <>
        <textarea
          ref={areaRef}
          className={css.input}
          rows={2}
          value={value}
          placeholder={canSteerQueue ? t('composer.placeholder.steerQueue') : tag === undefined ? t('composer.placeholder', { name: coordinator?.name ?? 'dsh' }) : tag.task === 'new' ? t('job.tagPlaceholderNew') : t('job.tagPlaceholder', { label: tag.label })}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false; justComposed.current = true }}
          onKeyUp={() => { justComposed.current = false }}
          onBlur={() => { composing.current = false; justComposed.current = false }}
        />
        <div className={css.row}>
          {speechRemote !== undefined && (
            <button
              type="button"
              className={css.voiceToggle}
              aria-label={t('voice.start')}
              title={t('voice.start')}
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={() => { setVoiceMode(true) }}
            >
              <IconMicrophone size={16} />
            </button>
          )}
          {attachable && (
            <>
              <button
                type="button"
                className={css.attach}
                aria-label={t('attach.add')}
                title={t('attach.add')}
                onMouseDown={(event) => { event.preventDefault() }}
                onClick={() => { fileInputRef.current?.click() }}
              >
                <IconPaperclipOutlineMedium size={16} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(event) => { addFiles([...event.target.files ?? []]); event.target.value = '' }}
              />
            </>
          )}
          {/* The main agent's model seat: the official per-session directory's
              own trigger, immediately before the Send/Stop circle (the
              official composer's order: model seat → send). It writes the
              SESSION selection only — an @-addressed member dispatch rides
              room's own submit remote and is never touched. Absent service =
              no picker. */}
          {external && coordinator.childSessionId !== undefined && renderMemberTools?.(coordinator.childSessionId, 'composer', { memberName: coordinator.name })}
          {external && coordinator.childSessionId !== undefined && renderMemberConfiguration?.(coordinator.childSessionId)}
          {!external && modelDirectory !== undefined && (
            <RoomModelPicker directory={modelDirectory} onError={setError} t={t} />
          )}
          {/* Sending queues a whole turn; stopping affects only the active coordinator. */}
          {running && (
            <button
              type="button"
              className={css.primary}
              aria-label={t('composer.stop')}
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={() => { if (external) stopMember?.(coordinator.name); else stop() }}
            >
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
                <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
              </svg>
            </button>
          )}
            <button
              type="button"
              className={css.primary}
              aria-label={t('composer.send')}
              disabled={busy || uploadsPending || (draft.trim() === '' && (!attachable || attachmentIds.length === 0))}
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={() => { void send(deliveryFor(false)) }}
            >
              <IconSendOutlineRegular size={16} />
            </button>
        </div>
        </>
        )}
      </div>
      {/* The stats row's home (the official composer dock) is hidden with the
          fallback; re-rendered here from the same projections. */}
      {/* An external coordinator keeps the members chip: the room session's
          own turn figures belong to its idle main agent, not the coordinator. */}
      <RoomStatsLine
        useProjection={useProjection}
        state={state}
        membersOnly={external}
        modelDirectory={modelDirectory}
        renderMemberTools={renderMemberTools}
        coordinatorSession={external ? coordinator.childSessionId : undefined}
        t={t}
      />
    </div>
  )
}
