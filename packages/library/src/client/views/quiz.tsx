/**
 * The chapter quiz in the sidebar, its result, and the daily review.
 *
 * A quiz is answered here: choice and fill questions are judged on the spot;
 * typed open answers keep the whole-paper coach handover. Every submitted answer
 * saves by revision without an automatic message; an explicit question review
 * sends one image, while finishing sends one contact sheet for the paper.
 * Only final settlement creates an Attempt and runs the assess cascade.
 * 「这题有问题」 voids a question.
 *
 * Review and custom practice use the same plain flashcards: front, flip,
 * self-rate. Only due review moves the schedule and answer statistics.
 *
 * @module @khorsheed/dsh-library/client/views/quiz
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { HandwritingEditor } from '@khorsheed/dsh-client-ui-handwriting/src/client/HandwritingEditor.tsx'
import { loadHandwritingPreferences } from '@khorsheed/dsh-client-ui-handwriting/src/preferences.ts'
import { createHandwritingDocument, normalizeHandwritingDocument, type HandwritingDocument } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'
import { LEITNER_INTERVAL_DAYS, type LibraryAssessResult, type LibraryAssessment, type LibraryAttempt, type LibraryCard, type LibraryCardQuery, type LibraryQuizQuestion, type LibraryReviewRating, type LibrarySitting, type LibrarySittingAnswer, type LibraryVerdict } from '../../types.ts'
import { choiceIndex, judgeFill } from '../judge.ts'
import { profileOf, type LibraryProfile } from '../../profiles.ts'
import { hasHandwritingContent, openQuizDraft, type QuizDraftAnswer, type QuizDraftStore } from '../quiz-drafts.ts'
import { readWithInk } from '../ink-delta.ts'
import { documentDigest, followHandwritingSave, pendingHandwriting, type Confirmation, type PendingHandwritingSave } from '../handwriting-recovery.ts'
import { useSittingSync } from '../sitting-sync.ts'
import { HandwritingPreview, handwritingImage, handwritingPaperImage } from '../handwriting.tsx'
import { IconMicrophone, useVoiceSnapshot, VoiceInput, VoiceInputBar, type VoiceErrorKind } from '@khorsheed/dsh-client-ui-voice-input/src/index.ts'
import { MathRetry, MathText, preloadMath, retryMath, splitBareMath, splitMath, Tex } from '../math.tsx'
import { Highlight, outcome, StateLine, useLoad, value, type Loaded, type ViewProps } from '../ui.tsx'
import { IconCheckOutlineMedium } from '../icons.tsx'
import { IconChatOutlineMedium, IconFlagOutlineMedium } from '../icons-local.tsx'
import { BUSY_MS, holdInteraction, markInteraction } from '@khorsheed/dsh-client-ui-agent-nav/src/client/follow.ts'
import css from '../LibraryPane.module.css'

/** How many unsubmitted question numbers the 交卷 hint lists before it trails off. */
const PENDING_SHOWN = 6
const ANSWERING_MARK_MS = BUSY_MS / 2
const HANDWRITING_SAVE_DELAY_MS = 300
const HANDWRITING_SYNC_PAUSE_MS = 750
const EMPTY_HANDWRITING = createHandwritingDocument()

/** One question's state in the sitting. */
type Answered = QuizDraftAnswer

interface SittingDraft {
  readonly answers: Readonly<Record<string, Answered>>
  readonly drafts: Readonly<Record<string, string>>
  readonly handwritings: Readonly<Record<string, HandwritingDocument>>
  readonly handedOver: boolean
  readonly at: string
}

function matchesHandwritingSave(save: PendingHandwritingSave, draft: HandwritingDocument | undefined, entry: Answered): boolean {
  return save.draft === draft && entry.handwriting !== undefined && JSON.stringify(entry.handwriting) === save.encoded
}

function answeredFromSitting(answer: LibrarySittingAnswer, question?: LibraryQuizQuestion, profile?: LibraryProfile): Answered {
  const given = answer.content.kind === 'text' ? answer.content.text : ''
  let local: Pick<Answered, 'pass' | 'unsure'> = {}
  if (answer.review === undefined && answer.content.kind === 'text' && question !== undefined && profile !== undefined) {
    if (question.kind === 'choice') local = { pass: question.options?.[choiceIndex(question.options ?? [], question.answer)] === given }
    if (question.kind === 'fill') {
      const judged = judgeFillAnswer(profile, given, question.answer)
      local = {
        ...(judged.pass === undefined ? {} : { pass: judged.pass }),
        ...(judged.unsure === undefined ? {} : { unsure: judged.unsure }),
      }
    }
  }
  return {
    given,
    ...(answer.content.kind === 'handwriting' ? { handwriting: normalizeHandwritingDocument(answer.content.document) } : {}),
    ...local,
    revision: answer.revision,
    ...(answer.review === undefined ? {} : { pass: answer.review.verdict.pass, review: answer.review }),
  }
}

/** Judge a fill: a match is right; a miss is wrong only where the spelling is the point, otherwise the coach confirms. */
function judgeFillAnswer(profile: LibraryProfile, given: string, key: string): Answered {
  if (judgeFill(profile.fill, given, key)) return { given, pass: true }
  return profile.fill === 'spelling' ? { given, pass: false } : { given, unsure: true }
}

type QuizViewProps = ViewProps & { projectId: string; resourceId: string | undefined; quizId: string; redoFrom?: string | undefined }

/** Restore on-device edits before making questions editable or opening a settled result. */
export function QuizView(props: QuizViewProps): ReactNode {
  const { p, projectId, resourceId, quizId } = props
  const { t, actions, useStore } = p
  const open = useMemo(() => {
    let pending: Promise<QuizDraftStore> | undefined
    return () => pending ??= openQuizDraft(quizId).catch(error => { pending = undefined; throw error })
  }, [projectId, quizId])
  const local = useLoad(open, [open])
  const rev = useStore(s => s.rev)
  const loaded = useLoad(async signal => {
    const getPaper = p.getQuizPaper
    if (getPaper) {
      const storage = await open()
      const paper = await readWithInk(storage.initial?.answers,
        known => outcome(getPaper(projectId, quizId, resourceId, signal, known)), signal)
      if (!signal.aborted) preloadMath(paper.assessment.questions)
      return paper
    }
    const result = await outcome(p.getAssessment(projectId, quizId))
    if (!signal.aborted) preloadMath(result.assessment.questions)
    const owningResourceId = resourceId ?? result.assessment.scope.resourceId
    const [history, path, sitting] = await Promise.all([
      value(p.listAttempts(projectId, undefined, quizId)),
      owningResourceId === undefined ? Promise.resolve(undefined) : value(p.getRoadmap(projectId, owningResourceId)),
      outcome(p.getSitting(projectId, quizId)),
    ])
    return { assessment: result.assessment, attempts: history.attempts, passRatio: path?.roadmap?.passRatio ?? 0.8, sitting: sitting.sitting }
  }, [projectId, resourceId, quizId, rev])
  if (local.data === undefined) return <>
    <PanelHeader title={t('node.quiz')} onBack={() => { actions.pop() }} backLabel={t('action.back')} moreLabel={t('action.more')} />
    <div className={css.body}><StateLine loaded={local} t={t} /></div>
  </>
  return <QuizPaper {...props} storage={local.data} loaded={loaded} />
}

function QuizPaper({ p, projectId, resourceId, quizId, redoFrom, storage, loaded }: QuizViewProps & {
  storage: QuizDraftStore
  loaded: Loaded<{
    assessment: LibraryAssessment
    attempts: readonly LibraryAttempt[]
    passRatio: number
    sitting?: LibrarySitting | undefined
    template?: import('../../types.ts').LibraryTemplate
    sittingVersion?: string | null
  }>
}): ReactNode {
  const { t, actions } = p
  const initialDraft = storage.initial
  const [draftState, setDraftState] = useState<SittingDraft>(() => ({
    answers: initialDraft?.answers ?? {},
    drafts: initialDraft?.drafts ?? {},
    handwritings: initialDraft?.handwritings ?? {},
    handedOver: initialDraft?.handedOver === true,
    at: initialDraft?.at ?? new Date().toISOString(),
  }))
  const { answers, drafts, handwritings, handedOver } = draftState
  const latestDraft = useRef(draftState)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const idleSave = useRef<number>(undefined)
  const unsavedDraft = useRef(false)
  const dirtyQuestions = useRef(new Set<string>())
  const localEdits = useRef<Set<string>>(undefined)
  const pendingWrites = useRef(new Set<ReadonlySet<string>>())
  const protectedDraft = useRef<SittingDraft>(undefined)
  const [draftSaveFailed, setDraftSaveFailed] = useState(false)
  const activeStrokes = useRef(new Set<string>())
  const lastPenUp = useRef(-Infinity)
  const inkSyncDelay = useCallback(() => {
    if (activeStrokes.current.size > 0) return HANDWRITING_SYNC_PAUSE_MS
    return Math.max(0, HANDWRITING_SYNC_PAUSE_MS - (performance.now() - lastPenUp.current))
  }, [])
  const draftOpen = useRef(true)

  const cancelDraftSave = useCallback((): void => {
    if (idleSave.current !== undefined) window.cancelIdleCallback(idleSave.current)
    idleSave.current = undefined
    clearTimeout(saveTimer.current)
    saveTimer.current = undefined
  }, [])
  const flushDraft = useCallback((): void => {
    cancelDraftSave()
    if (!unsavedDraft.current) return
    unsavedDraft.current = false
    const changed = dirtyQuestions.current
    const local = localEdits.current
    dirtyQuestions.current = new Set()
    localEdits.current = undefined
    if (local !== undefined) pendingWrites.current.add(local)
    void storage.save(latestDraft.current, changed).then(saved => {
      if (local !== undefined) pendingWrites.current.delete(local)
      if (!draftOpen.current) return
      if (!saved) {
        unsavedDraft.current = true
        for (const id of changed) dirtyQuestions.current.add(id)
        if (local !== undefined) {
          localEdits.current ??= new Set()
          for (const id of local) localEdits.current.add(id)
        }
        setDraftSaveFailed(true)
      } else if (!unsavedDraft.current) {
        setDraftSaveFailed(false)
      }
    })
  }, [cancelDraftSave, storage])
  const flushOnExit = useCallback((): void => {
    if (!draftOpen.current) return
    const current = latestDraft.current
    if (protectedDraft.current !== current && (localEdits.current !== undefined || pendingWrites.current.size > 0)) {
      const changed = new Set(localEdits.current)
      for (const write of pendingWrites.current) for (const id of write) changed.add(id)
      // WebKit can stop an IndexedDB transaction when the page unloads.
      storage.protectOnExit(current, changed)
      protectedDraft.current = current
    }
    flushDraft()
  }, [flushDraft, storage])
  const scheduleDraftSave = useCallback((): void => {
    cancelDraftSave()
    if (unsavedDraft.current && activeStrokes.current.size === 0) {
      // Structured clone and the localStorage fallback can both block input.
      // Cancel both stages on the next contact. Exit protection bypasses them.
      saveTimer.current = setTimeout(() => {
        if (typeof window.requestIdleCallback === 'function' && typeof window.cancelIdleCallback === 'function') {
          idleSave.current = window.requestIdleCallback(flushDraft, { timeout: 300 })
        } else {
          saveTimer.current = setTimeout(flushDraft, 200)
        }
      }, HANDWRITING_SAVE_DELAY_MS)
    }
  }, [cancelDraftSave, flushDraft])
  const updateDraft = useCallback((patch: Partial<Omit<SittingDraft, 'at'>>, changedQuestions: readonly string[], options?: { deferSave?: boolean; refresh?: boolean; fromHost?: boolean }): void => {
    if (!draftOpen.current) return
    const next = { ...latestDraft.current, ...patch, at: new Date().toISOString() }
    latestDraft.current = next
    if (options?.refresh !== false) setDraftState(next)
    unsavedDraft.current = true
    for (const id of changedQuestions) dirtyQuestions.current.add(id)
    if (options?.fromHost !== true) {
      localEdits.current ??= new Set()
      for (const id of changedQuestions) localEdits.current.add(id)
    }
    if (options?.deferSave === true || activeStrokes.current.size > 0) scheduleDraftSave()
    else flushDraft()
  }, [flushDraft, scheduleDraftSave])
  const changeStrokeActivity = useCallback((id: string, active: boolean): void => {
    if (active) activeStrokes.current.add(id)
    else if (activeStrokes.current.delete(id)) lastPenUp.current = performance.now()
    scheduleDraftSave()
  }, [scheduleDraftSave])
  const discardDraft = useCallback((): void => {
    if (!draftOpen.current) return
    draftOpen.current = false
    unsavedDraft.current = false
    dirtyQuestions.current.clear()
    localEdits.current = undefined
    cancelDraftSave()
    void storage.clear().catch(() => { /* A settled attempt still takes precedence over its older local draft. */ })
  }, [cancelDraftSave, storage])
  useEffect(() => {
    draftOpen.current = true
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') flushOnExit()
      else scheduleDraftSave()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flushOnExit)
    return () => {
      flushOnExit()
      draftOpen.current = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flushOnExit)
    }
  }, [flushOnExit, scheduleDraftSave])

  // Opening the handwriting editor can store a blank document for its mode and paper settings.
  const editing = useRef(new Set([
    ...Object.keys(initialDraft?.drafts ?? {}),
    ...Object.keys(initialDraft?.handwritings ?? {}),
  ].filter(id => initialDraft?.answers[id] === undefined
    && ((initialDraft?.drafts?.[id] ?? '').trim() !== '' || hasHandwritingContent(initialDraft?.handwritings?.[id])))))
  const handwritingSaves = useRef(new Map<string, PendingHandwritingSave>())
  const [notice, setNotice] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const assessment = loaded.data?.assessment
  const paperResourceId = resourceId ?? assessment?.scope.resourceId
  // The project's profile decides how a fill is judged and whether answers preview math.
  const project = useLoad(() => outcome(p.getProject(projectId)).then(detail => detail.project), [projectId], !p.getQuizPaper)
  const profile = profileOf(loaded.data?.template ?? project.data?.template)
  const isRetake = assessment?.type === 'retake'
  const quiz = assessment !== undefined && (assessment.type === 'quiz' || assessment.type === 'retake') && assessment.questions !== undefined
    ? { ...assessment, questions: assessment.questions }
    : undefined
  const onBaseline = useCallback(() => {
    retryMath()
    for (const save of handwritingSaves.current.values()) save.wake?.()
  }, [])
  useEffect(() => {
    const saves = handwritingSaves.current
    return () => {
      for (const save of saves.values()) save.controller.abort()
      saves.clear()
    }
  }, [projectId, quizId])
  const submitted = useCallback(() => latestDraft.current.answers, [])
  const liveSync = useSittingSync(p, projectId, p.getQuizPaper && !loaded.data ? undefined : quizId, inkSyncDelay, onBaseline, loaded.data, submitted)
  const sitting = liveSync === undefined ? loaded.data?.sitting : liveSync.sitting
  const loadedAttempt = loaded.data?.attempts.find(attempt => attempt.assessmentId === quizId)
  const liveAttempt = liveSync?.attempts.find(attempt => attempt.assessmentId === quizId)
  const latestAttempt = loadedAttempt !== undefined && (liveAttempt === undefined || loadedAttempt.at > liveAttempt.at)
    ? loadedAttempt : liveAttempt
  useEffect(() => {
    if (sitting === undefined || quiz === undefined) return
    const submittedAnswers = Object.entries(sitting.answers)
    if (submittedAnswers.length === 0) return
    const questions = new Map(quiz.questions.map(question => [question.id, question]))
    const current = latestDraft.current
    const next = { ...current.answers }
    const changed: string[] = []
    for (const [id, answer] of submittedAnswers) {
      const previous = current.answers[id]
      // A full-paper refresh can arrive after the small receipt for a later revision.
      if (previous?.revision !== undefined && previous.revision > answer.revision) continue
      if (answer.content.kind === 'handwriting' && previous?.handwriting !== undefined && previous.void !== true
        && previous.revision === answer.revision && previous.review?.at === answer.review?.at) continue
      const entry = answeredFromSitting(answer, questions.get(id), profile)
      if (editing.current.has(id)) {
        if (answer.content.kind === 'text') {
          const draft = current.drafts[id]
          if (draft === undefined || draft !== initialDraft?.drafts?.[id] || draft !== entry.given) continue
        } else {
          const draft = current.handwritings[id]
          const save = handwritingSaves.current.get(id)
          if (save !== undefined && matchesHandwritingSave(save, draft, entry)) {
            handwritingSaves.current.delete(id)
            save.acknowledge()
          } else {
            // A restored draft can match an answer whose save reached the host before its reply was lost.
            if (draft === undefined || draft !== initialDraft?.handwritings?.[id] || current.drafts[id] !== initialDraft?.drafts?.[id]
              || JSON.stringify(draft) !== JSON.stringify(entry.handwriting)) continue
          }
        }
        editing.current.delete(id)
      }
      next[id] = entry
      changed.push(id)
    }
    if (changed.length > 0) updateDraft({ answers: next }, changed, { deferSave: unsavedDraft.current, fromHost: true })
  }, [sitting?.updatedAt, quiz?.questions, profile.fill, updateDraft])
  const settledResult = useMemo<LibraryAssessResult | undefined>(() => {
    if (loaded.data === undefined || assessment === undefined || latestAttempt === undefined || latestAttempt.id === redoFrom) return undefined
    if (initialDraft !== undefined && latestAttempt.at < initialDraft.at) return undefined
    if (sitting !== undefined && sitting.updatedAt > latestAttempt.at && Object.keys(sitting.answers).length > 0) return undefined
    // Only durable facts are rebuilt; ephemeral card / point deltas are not guessed.
    return {
      attempt: latestAttempt,
      cardUpdates: [],
      unlocked: [],
      passRatio: loaded.data.passRatio,
      ...(assessment.type === 'quiz' && assessment.scope.nodeId !== undefined && latestAttempt.ratio >= loaded.data.passRatio ? { completed: assessment.scope.nodeId } : {}),
    }
  }, [initialDraft, loaded.data, assessment, latestAttempt, redoFrom, sitting])
  useEffect(() => {
    if (quiz === undefined || handedOver || settledResult !== undefined) return
    return holdInteraction(ANSWERING_MARK_MS)
  }, [quiz?.id, handedOver, settledResult])
  useEffect(() => {
    if (quiz?.id !== quizId || redoFrom !== undefined) return
    p.rememberQuiz?.(projectId, quizId, !handedOver && !settledResult && !quiz.supersededBy)
  }, [p.sessionId, projectId, quizId, quiz?.id, quiz?.supersededBy, redoFrom, handedOver, settledResult])
  const total = quiz?.questions.length ?? 0
  const done = quiz === undefined ? 0 : quiz.questions.filter(item => answers[item.id] !== undefined).length
  // The questions still holding 交卷 back, by paper number. 交卷 stays clickable: pressing it early lands on the first of
  // them, marks every one on the paper, and lists a capped few under the button — no standing reminder while answering.
  const pending = quiz === undefined ? [] : quiz.questions.flatMap((item, at) => answers[item.id] === undefined
    ? [{ id: item.id, number: at + 1, drafted: (drafts[item.id] ?? '').trim() !== '' || hasHandwritingContent(handwritings[item.id]) }]
    : [])
  const [nudged, setNudged] = useState(false)
  const shown = pending.slice(0, PENDING_SHOWN)
  const drafted = pending.filter(item => item.drafted).slice(0, PENDING_SHOWN)
  const [handwritingModes, setHandwritingModes] = useState<ReadonlySet<string>>(() => new Set())
  const changeHandwritingMode = useCallback((id: string, active: boolean): void => {
    setHandwritingModes(current => {
      if (current.has(id) === active) return current
      const next = new Set(current)
      if (active) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const handwritingActive = handwritingModes.size > 0
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const body = bodyRef.current
    if (!handwritingActive || body === null) return
    const surface = body.closest<HTMLElement>('[data-sidebar-right-session]') ?? body.parentElement ?? body
    const clearSelection = (): void => { body.ownerDocument.defaultView?.getSelection()?.removeAllRanges() }
    const prevent = (event: Event): void => { event.preventDefault() }
    const pointerDown = (event: PointerEvent): void => { if (event.pointerType === 'pen') clearSelection() }
    const touchMove = (event: TouchEvent): void => { if (event.touches.length > 1) event.preventDefault() }
    const selectionWithin = (node: Node | null): boolean => {
      if (node === null) return false
      if (surface.contains(node)) return true
      const element = node instanceof Element ? node : node.parentElement
      return element !== null && element.closest('[data-sidebar-right-tab], [data-dockkit-tab-title]') !== null
    }
    const selectionChange = (): void => {
      const selection = body.ownerDocument.defaultView?.getSelection()
      if (selection === null || selection === undefined || selection.isCollapsed) return
      if (selectionWithin(selection.anchorNode) || selectionWithin(selection.focusNode)) selection.removeAllRanges()
    }
    surface.setAttribute('data-library-handwriting', 'true')
    clearSelection()
    body.ownerDocument.addEventListener('selectionchange', selectionChange, true)
    surface.addEventListener('selectstart', prevent, true)
    surface.addEventListener('gesturestart', prevent, true)
    surface.addEventListener('gesturechange', prevent, true)
    surface.addEventListener('pointerdown', pointerDown, true)
    surface.addEventListener('touchmove', touchMove, { capture: true, passive: false })
    return () => {
      surface.removeAttribute('data-library-handwriting')
      body.ownerDocument.removeEventListener('selectionchange', selectionChange, true)
      surface.removeEventListener('selectstart', prevent, true)
      surface.removeEventListener('gesturestart', prevent, true)
      surface.removeEventListener('gesturechange', prevent, true)
      surface.removeEventListener('pointerdown', pointerDown, true)
      surface.removeEventListener('touchmove', touchMove, true)
    }
  }, [handwritingActive])
  const jumpTo = (id: string): void => {
    const card = [...(bodyRef.current?.querySelectorAll<HTMLElement>('[data-question]') ?? [])].find(el => el.dataset.question === id)
    if (card === undefined) return
    card.scrollIntoView({ behavior: 'smooth', block: 'center' })
    card.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)')?.focus({ preventScroll: true })
  }

  const record = (id: string, entry: Answered): void => {
    if (entry.handwriting !== undefined && entry.void === true) editing.current.add(id)
    updateDraft({ answers: { ...latestDraft.current.answers, [id]: entry } }, [id])
  }

  const forgetSave = (id: string): void => {
    handwritingSaves.current.get(id)?.controller.abort()
    handwritingSaves.current.delete(id)
  }

  const recordDraft = (id: string, text: string): void => {
    forgetSave(id)
    updateDraft({ drafts: { ...latestDraft.current.drafts, [id]: text } }, [id])
  }

  const recordHandwriting = (id: string, document: HandwritingDocument): void => {
    const current = latestDraft.current
    const hasContent = hasHandwritingContent(document)
    if (current.answers[id] === undefined && hasContent) editing.current.add(id)
    const pending = handwritingSaves.current.get(id)
    if (pending !== undefined && pending.draft !== document) forgetSave(id)
    // The editor paints each stroke. The paper only needs to refresh when the
    // question starts or stops counting as an unsubmitted, nonempty answer.
    const refresh = hasHandwritingContent(current.handwritings[id]) !== hasContent
    updateDraft({ handwritings: { ...current.handwritings, [id]: document } }, [id], { deferSave: true, refresh })
  }

  const submitText = async (question: LibraryQuizQuestion, entry: Answered): Promise<void> => {
    forgetSave(question.id)
    const controller = new AbortController()
    const timeout = new Error(t('quiz.submitTimeout'))
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(timeout); controller.abort(timeout) }, 20_000)
    })
    try {
      const saved = await Promise.race([
        outcome(p.saveSittingAnswer(projectId, quizId, question.id, { kind: 'text', text: entry.given }, controller.signal)),
        deadline,
      ])
      editing.current.delete(question.id)
      record(question.id, { ...entry, revision: saved.revision })
    } catch (error) {
      editing.current.add(question.id)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  const readConfirmation = async (id: string, save: PendingHandwritingSave): Promise<Confirmation> => {
    try {
      const deadline = AbortSignal.timeout(4_000)
      const signal = typeof AbortSignal.any === 'function' ? AbortSignal.any([save.controller.signal, deadline]) : deadline
      let entry: Answered
      if (p.getHandwritingReceipt !== undefined && globalThis.crypto?.subtle !== undefined) {
        save.digest ??= documentDigest(save.encoded)
        const [{ receipt }, digest] = await Promise.all([
          outcome(p.getHandwritingReceipt(projectId, quizId, id, signal)), save.digest,
        ])
        if (receipt?.documentSha256 !== digest) return 'different'
        entry = {
          given: '', handwriting: save.draft, revision: receipt.revision,
          ...(receipt.review === undefined ? {} : { review: receipt.review, pass: receipt.review.verdict.pass }),
        }
      } else {
        // Web Crypto may be unavailable on a local HTTP origin.
        const { sitting } = await outcome(p.getSitting(projectId, quizId, signal))
        const answer = sitting?.answers[id]
        if (answer?.content.kind !== 'handwriting') return 'different'
        entry = answeredFromSitting(answer)
        if (!matchesHandwritingSave(save, save.draft, entry)) return 'different'
      }
      if (signal.aborted || save.controller.signal.aborted || !draftOpen.current || activeStrokes.current.has(id)
        || handwritingSaves.current.get(id) !== save || latestDraft.current.handwritings[id] !== save.draft) return 'unknown'
      handwritingSaves.current.delete(id)
      editing.current.delete(id)
      record(id, entry)
      save.acknowledge()
      setNotice(t('quiz.answerSaved'))
      return 'saved'
    } catch {
      return 'unknown'
    }
  }

  const confirmHandwritingSave = (id: string, save: PendingHandwritingSave): Promise<Confirmation> => {
    save.checking ??= Promise.race([
      save.received.then(() => 'saved' as const),
      readConfirmation(id, save),
    ]).finally(() => { delete save.checking })
    return save.checking
  }

  const submitHandwriting = async (question: LibraryQuizQuestion): Promise<void> => {
    const id = question.id
    const document = latestDraft.current.handwritings[id] ?? EMPTY_HANDWRITING
    flushDraft()
    const previous = handwritingSaves.current.get(id)
    if (previous?.draft === document) {
      const result = await confirmHandwritingSave(id, previous)
      if (result === 'saved' || handwritingSaves.current.get(id) !== previous) return
      if (result === 'unknown') throw new Error(t('quiz.confirmHandwriting'))
      forgetSave(id)
    }
    const controller = new AbortController()
    const timeout = new Error(t('quiz.submitTimeout'))
    let save: PendingHandwritingSave | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(timeout); controller.abort(timeout) }, 20_000)
    })
    try {
      const image = await Promise.race([handwritingImage(document), deadline])
      const stored = await Promise.race([outcome(p.savePhoto(image.data, 'image/png', controller.signal)), deadline])
      const content = { kind: 'handwriting' as const, document: image.document, attachment: stored.attachment }
      if (!draftOpen.current || latestDraft.current.handwritings[id] !== document) return
      save = pendingHandwriting(document, JSON.stringify(content.document))
      handwritingSaves.current.set(id, save)
      const saved = await Promise.race([outcome(p.saveSittingAnswer(projectId, quizId, id, content, controller.signal)), save.received, deadline])
      if (saved !== undefined && handwritingSaves.current.get(id) === save) {
        handwritingSaves.current.delete(id)
        editing.current.delete(id)
        record(id, answeredFromSitting({ ...saved, content }))
        save.acknowledge()
      }
      setNotice(t('quiz.answerSaved'))
    } catch (error) {
      if (save !== undefined) {
        const pending = save
        if (await confirmHandwritingSave(id, pending) === 'saved') return
        if (handwritingSaves.current.get(id) !== pending) return
        followHandwritingSave(pending, () => confirmHandwritingSave(id, pending), inkSyncDelay)
        if (error === timeout || controller.signal.aborted) throw new Error(t('quiz.confirmHandwriting'))
      }
      throw error
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
  }

  const reviewHandwriting = async (question: LibraryQuizQuestion): Promise<void> => {
    const entry = answers[question.id]
    if (entry?.handwriting === undefined || entry.revision === undefined) return
    const image = await handwritingImage(entry.handwriting)
    void p.bindTarget(resourceId === undefined ? { projectId } : { projectId, resourceId })
    const file = new File([image.blob], `${quizId}-${question.id}-r${entry.revision}.png`, { type: 'image/png' })
    const sent = await p.sendPhoto(file, t('prime.reviewHandwriting', {
      quiz: quizId,
      question: question.id,
      revision: String(entry.revision),
      number: String((quiz?.questions.findIndex(candidate => candidate.id === question.id) ?? 0) + 1),
      prompt: question.prompt,
    }))
    if (!handedOver) markInteraction()
    setNotice(sent ? t('quiz.reviewSent') : t('notice.noConversation'))
  }

  // 改答案: an open answer the coach has not seen yet goes back to a draft. Judged
  // answers stay put — their key is already on screen.
  const reopen = (id: string): void => {
    const { answers, drafts, handwritings } = latestDraft.current
    const current = answers[id]
    const rest = { ...answers }
    delete rest[id]
    const nextDrafts = current?.handwriting === undefined ? { ...drafts, [id]: current?.given ?? '' } : drafts
    const nextHandwritings = current?.handwriting === undefined ? handwritings : { ...handwritings, [id]: current.handwriting }
    editing.current.add(id)
    updateDraft({ answers: rest, drafts: nextDrafts, handwritings: nextHandwritings }, [id])
  }

  // 讲讲这题: a draft in the conversation input naming the question — before
  // answering it asks for the approach (not the answer), after it asks why.
  const explain = (question: LibraryQuizQuestion, number: number): boolean => {
    if (quiz === undefined) return false
    void p.bindTarget(resourceId === undefined ? { projectId } : { projectId, resourceId })
    const entry = answers[question.id]
    const key = question.kind === 'choice'
      ? (question.options ?? []).map((option, at) => `${String.fromCharCode(65 + at)}. ${option}`).join('  ')
      : ''
    const text = entry === undefined || entry.void === true
      ? t('prime.explainHint', { quiz: quiz.id, number: String(number), prompt: question.prompt, options: key })
      : t('prime.explainAfter', {
        quiz: quiz.id,
        number: String(number),
        prompt: question.prompt,
        options: key,
        given: entry.given === '' ? t('quiz.explainBlank') : entry.given,
        answer: question.answer,
        verdict: entry.pass === true ? t('quiz.explainRight') : entry.pass === false ? t('quiz.explainWrong') : t('quiz.explainOpen'),
      })
    const primed = p.primeConversation(text.replace(/\n\n+/g, '\n'))
    if (primed && !handedOver) markInteraction()
    return primed
  }

  const reviewPaper = async (): Promise<void> => {
    if (quiz === undefined) return
    const entries = quiz.questions.flatMap((item, at) => {
      const entry = answers[item.id]
      if (entry?.handwriting === undefined || entry.revision === undefined || entry.void === true) return []
      return [{ id: item.id, number: at + 1, revision: entry.revision, document: entry.handwriting }]
    })
    const lines = quiz.questions.map(item => {
      const entry = answers[item.id]
      const mark = entry?.void === true ? t('quiz.handVoid') : entry?.pass === true ? '✓' : entry?.pass === false ? '✗' : entry?.unsure === true ? t('quiz.handUnsure', { key: item.answer }) : t('quiz.handOpen')
      const given = entry?.handwriting === undefined ? (entry?.given ?? '') : `${t('quiz.handwritingAnswer')} · r${entry.revision}`
      return `- ${item.id}：${given}（${mark}）`
    })
    setBusy(true)
    try {
      const image = await handwritingPaperImage(entries)
      void p.bindTarget(resourceId === undefined ? { projectId } : { projectId, resourceId })
      const sent = await p.sendPhoto(new File([image.blob], `${quiz.id}-paper.png`, { type: 'image/png' }), t('prime.reviewPaper', { quiz: quiz.id, answers: lines.join('\n') }))
      setNotice(sent ? t('quiz.paperSent') : t('notice.noConversation'))
      if (sent) updateDraft({ handedOver: true }, [])
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const finish = async (): Promise<void> => {
    if (quiz === undefined) return
    const open = quiz.questions.filter(item => answers[item.id]?.void !== true && answers[item.id]?.pass === undefined)
    if (open.some(item => answers[item.id]?.handwriting !== undefined)) {
      await reviewPaper()
      return
    }
    if (open.length > 0) {
      // Open answers need the coach: hand over the whole sitting.
      const lines = quiz.questions.map(item => {
        const entry = answers[item.id]
        const mark = entry?.void === true ? t('quiz.handVoid') : entry?.pass === true ? '✓' : entry?.pass === false ? '✗' : entry?.unsure === true ? t('quiz.handUnsure', { key: item.answer }) : t('quiz.handOpen')
        const given = entry?.handwriting === undefined ? (entry?.given ?? '') : t('quiz.handwritingAnswer')
        return `- ${item.id}：${given}（${mark}）`
      })
      const primed = p.primeConversation(t('prime.grade', { quiz: quiz.id, answers: lines.join('\n') }))
      setNotice(primed ? t('quiz.handedOver') : t('notice.noConversation'))
      if (primed) updateDraft({ handedOver: true }, [])
      return
    }
    const verdicts: LibraryVerdict[] = quiz.questions.flatMap(item => {
      const entry = answers[item.id]
      if (entry?.handwriting !== undefined && entry.void !== true) return []
      return [{
        task: item.id,
        criterion: entry?.overruled === true ? `${item.prompt.slice(0, 100)}（学员改判：与答案等价）` : item.prompt.slice(0, 120),
        pass: entry?.pass === true,
        evidence: item.evidence.quote ?? item.answer,
        by: 'self' as const,
        ...(entry?.void === true ? { void: true } : {}),
      }]
    })
    setBusy(true)
    try {
      const result = await outcome(sitting === undefined ? p.putAttempt(projectId, quiz.id, verdicts) : p.finishSitting(projectId, quiz.id, verdicts))
      discardDraft()
      actions.replace({ view: 'result', projectId, ...(resourceId === undefined ? {} : { resourceId }), result })
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (settledResult === undefined) return
    discardDraft()
    actions.replace({ view: 'result', projectId, ...(paperResourceId === undefined ? {} : { resourceId: paperResourceId }), result: settledResult })
  }, [actions, projectId, paperResourceId, discardDraft, settledResult])

  if (settledResult !== undefined) return <ResultView p={p} projectId={projectId} resourceId={paperResourceId} result={settledResult} />

  return (
    <>
      <PanelHeader
        title={quiz === undefined ? t('node.quiz') : t(isRetake ? 'quiz.retakeProgress' : 'quiz.progress', { at: String(done), total: String(total) })}
        onBack={() => { actions.pop() }}
        backLabel={t('action.back')}
        moreLabel={t('action.more')}
      />
      <div className={css.body} ref={bodyRef} data-handwriting={handwritingActive ? 'true' : undefined}>
        <StateLine loaded={loaded} t={t} />
        {quiz !== undefined && (
          <div className={css.progress} aria-hidden="true"><i style={{ width: `${total === 0 ? 0 : Math.round((done / total) * 100)}%` }} /></div>
        )}
        <MathRetry label={t('quiz.retryMath')} />
        {quiz?.questions.map((question, at) => (
          <QuestionCard
            profile={profile}
            key={question.id}
            p={p}
            number={at + 1}
            question={question}
            answered={answers[question.id]}
            draft={drafts[question.id] ?? ''}
            onDraft={text => { recordDraft(question.id, text) }}
            getHandwritingDraft={() => latestDraft.current.handwritings[question.id]}
            onHandwritingDraft={document => { recordHandwriting(question.id, document) }}
            onAnswer={entry => { record(question.id, entry) }}
            onSubmitText={entry => submitText(question, entry)}
            onSubmitHandwriting={question.kind !== 'choice' && !handedOver ? () => submitHandwriting(question) : undefined}
            onReviewHandwriting={question.kind !== 'choice' && !handedOver ? () => reviewHandwriting(question) : undefined}
            onReopen={handedOver ? undefined : () => { reopen(question.id) }}
            pending={nudged && answers[question.id] === undefined}
            onExplain={() => explain(question, at + 1)}
            onHandwritingMode={changeHandwritingMode}
            onStrokeActivity={changeStrokeActivity}
            draftSaveFailed={draftSaveFailed}
          />
        ))}
        {notice !== undefined && <div className={css.notice}>{notice}</div>}
        {quiz !== undefined && (
          <div className={css.actions}>
            <button
              type="button"
              className={css.primary}
              disabled={busy || handedOver}
              onClick={() => {
                if (pending[0] === undefined) { void finish(); return }
                setNudged(true)
                jumpTo(pending[0].id)
              }}
            >
              {handedOver ? t('quiz.handedOverButton') : busy ? t('quiz.finishing') : t('quiz.finish')}
            </button>
          </div>
        )}
        {quiz !== undefined && nudged && !handedOver && pending.length > 0 && (
          <div className={css.pending} role="status">
            <span className={css.muted}>{t('quiz.pending', { count: String(pending.length) })}</span>
            {shown.map(item => (
              <button key={item.id} type="button" className={css.textButton} title={t('quiz.jumpTo', { number: String(item.number) })} onClick={() => { jumpTo(item.id) }}>
                {item.number}
              </button>
            ))}
            {pending.length > shown.length && <span className={css.muted}>…</span>}
            {drafted.length > 0 && (
              <span className={css.muted}>{t('quiz.pendingDrafted', { numbers: drafted.map(item => item.number).join('、') + (pending.filter(item => item.drafted).length > drafted.length ? '…' : '') })}</span>
            )}
          </div>
        )}
      </div>
    </>
  )
}

/** One question on the paper: its number, two tags, the answer control, the feedback. The evidence quote shows only after answering — quoted up front, it often IS the answer. */
const noVoiceSubscribe = () => () => undefined
const noVoiceRemote = () => undefined

function QuestionCard({ p, profile, question, number, answered, draft, getHandwritingDraft, onDraft, onHandwritingDraft, onAnswer, onSubmitText, onSubmitHandwriting, onReviewHandwriting, onReopen, pending, onExplain, onHandwritingMode, onStrokeActivity, draftSaveFailed }: {
  p: ViewProps['p']
  profile: LibraryProfile
  question: LibraryQuizQuestion
  number: number
  answered: Answered | undefined
  draft: string
  getHandwritingDraft: () => HandwritingDocument | undefined
  onDraft: (value: string) => void
  onHandwritingDraft: (value: HandwritingDocument) => void
  onAnswer: (entry: Answered) => void
  onSubmitText: (entry: Answered) => Promise<void>
  onSubmitHandwriting: (() => Promise<void>) | undefined
  onReviewHandwriting: (() => Promise<void>) | undefined
  /** Take a submitted answer back to editing; undefined once the sitting is handed to the coach. */
  onReopen: (() => void) | undefined
  /** 交卷 was pressed while this one is still unsubmitted: its number turns amber. */
  pending: boolean
  /** Put a 讲讲这题 draft into the conversation input; false without a conversation. */
  onExplain: () => boolean
  onHandwritingMode: (id: string, active: boolean) => void
  onStrokeActivity: (id: string, active: boolean) => void
  draftSaveFailed: boolean
}): ReactNode {
  const { t } = p
  const [explained, setExplained] = useState<'primed' | 'failed' | undefined>()
  const handwritingDraft = getHandwritingDraft()
  const answerMode = answered === undefined ? undefined : answered.handwriting === undefined ? 'keyboard' : 'handwriting'
  const [draftMode, setMode] = useState<'keyboard' | 'handwriting'>(() => answerMode ?? (handwritingDraft === undefined ? 'keyboard' : 'handwriting'))
  const mode = answerMode ?? draftMode
  const editingHandwriting = mode === 'handwriting' && answered === undefined
  useEffect(() => {
    onHandwritingMode(question.id, editingHandwriting)
    return () => { onHandwritingMode(question.id, false) }
  }, [editingHandwriting, onHandwritingMode, question.id])
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | undefined>()
  const correct = question.kind === 'choice' ? choiceIndex(question.options ?? [], question.answer) : -1
  const evidenceTone = question.evidence.kind === 'photo' ? 'photo' : question.evidence.kind === 'web' ? 'web' : 'know'
  // A choice or fill quote often IS the answer, so it waits for the feedback.
  // An open question's quote frames the discussion but can hand the answer
  // over just the same — it stays folded behind 参考原文 until peeked or answered.
  const quoteUpfront = question.kind === 'free'
  const [peek, setPeek] = useState(false)
  // The answer box grows with what you type (up to a cap, then it scrolls).
  const answerRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = answerRef.current
    if (el === null) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [draft, answered])
  useEffect(() => {
    if (answerMode === undefined) return
    setMode(answerMode)
    setSubmitError(undefined)
  }, [answerMode, answered?.revision])
  const editingDocument = handwritingDraft ?? EMPTY_HANDWRITING
  // Voice input belongs to keyboard mode: the transcript IS draft text. The
  // controller is created once per card; every callback goes through refs so
  // a stale closure never writes an older draft over a newer one.
  const voiceDraft = useRef(draft)
  voiceDraft.current = draft
  const onDraftRef = useRef(onDraft)
  onDraftRef.current = onDraft
  const beforeVoice = useRef('')
  const [voiceInserted, setVoiceInserted] = useState(false)
  // The speech namespace installs asynchronously after apply: subscribe
  // instead of caching a probe, so the microphone appears when it lands.
  const speechRemote = useSyncExternalStore(p.voice?.subscribe ?? noVoiceSubscribe, p.voice?.remote ?? noVoiceRemote)
  const voice = useMemo<VoiceInput | undefined>(() => speechRemote === undefined ? undefined : new VoiceInput({
    speech: speechRemote,
    onTranscript: text => {
      const current = voiceDraft.current
      const at = answerRef.current?.selectionStart ?? current.length
      const glue = current.length > 0 && at === current.length && !current.endsWith('\n') ? '\n' : ''
      beforeVoice.current = current
      onDraftRef.current(current.slice(0, at) + glue + text + current.slice(at))
      setVoiceInserted(true)
    },
  }), [speechRemote])
  const voiceSnapshot = useVoiceSnapshot(voice)
  useEffect(() => () => { void voice?.dispose() }, [voice])
  useEffect(() => { if (answered !== undefined) { void voice?.cancel(); setVoiceInserted(false) } }, [answered, voice])
  const voiceErrorKey = (kind: VoiceErrorKind) => ({
    'not-ready': 'quiz.voiceNotReady', permission: 'quiz.voicePermission', empty: 'quiz.voiceEmpty',
    unavailable: 'quiz.voiceUnavailable', deviceMissing: 'quiz.voiceUnavailable', interrupted: 'quiz.voiceInterrupted',
    transcription: 'quiz.voiceFailed', unknown: 'quiz.voiceFailed',
  } as const)[kind]
  const selectMode = (next: 'keyboard' | 'handwriting'): void => {
    void voice?.cancel()
    setVoiceInserted(false)
    if (next === 'handwriting' && getHandwritingDraft() === undefined) {
      const { background, paperColor } = loadHandwritingPreferences()
      onHandwritingDraft(createHandwritingDocument({ background, paperColor }))
    }
    setMode(next)
  }
  const runSubmission = (operation: () => Promise<void>): void => {
    setSubmitting(true)
    setSubmitError(undefined)
    void operation().catch((error: unknown) => {
      setSubmitError(error instanceof Error ? error.message : String(error))
    }).finally(() => { setSubmitting(false) })
  }
  return (
    <section className={css.question} data-question={question.id} data-pending={pending}>
      <div className={css.chips}>
        <span className={css.optionKey} aria-hidden="true">{number}</span>
        <span className={css.chip} data-tone={question.target.kind === 'asked' || question.target.kind === 'missed' ? 'weak' : undefined}>{t(`target.${question.target.kind}`)}</span>
        <span className={css.chip} data-tone={evidenceTone}>{t(`evidence.${question.evidence.kind}`)}</span>
      </div>
      <div className={css.prompt}><MathText text={question.prompt} /></div>
      {quoteUpfront && question.evidence.quote !== undefined && answered === undefined && (
        <div className={css.row}>
          <button type="button" className={css.textButton} aria-expanded={peek} onClick={() => { setPeek(!peek) }}>{t(peek ? 'quiz.hideQuote' : 'quiz.showQuote')}</button>
        </div>
      )}
      {quoteUpfront && question.evidence.quote !== undefined && (peek || answered !== undefined) && (
        <blockquote className={css.quote}>{question.evidence.quote}</blockquote>
      )}
      {question.kind === 'choice' && (
        <div className={css.options}>
          {(question.options ?? []).map((option, at) => {
            const chosen = answered?.given === option
            const state = answered === undefined || answered.void === true ? undefined : at === correct ? 'ok' : chosen ? 'bad' : undefined
            return (
              <button
                key={option}
                type="button"
                className={css.option}
                data-state={state}
                disabled={answered !== undefined || submitting}
                onClick={() => { runSubmission(() => onSubmitText({ given: option, pass: at === correct })) }}
              >
                <span className={css.optionKey}>{String.fromCharCode(65 + at)}</span>
                <span><MathText text={option} /></span>
              </button>
            )
          })}
        </div>
      )}
      {question.kind !== 'choice' && (
        <div className={css.answerMode} role="group" aria-label={t('quiz.answerMode')}>
          <button type="button" aria-pressed={mode === 'keyboard'} disabled={answered !== undefined || submitting} onClick={() => { selectMode('keyboard') }}>{t('quiz.keyboard')}</button>
          <button type="button" aria-pressed={mode === 'handwriting'} disabled={answered !== undefined || submitting} onClick={() => { selectMode('handwriting') }}>{t('quiz.handwriting')}</button>
        </div>
      )}
      {question.kind !== 'choice' && mode === 'keyboard' && (
        <>
          <div className={css.answerInput} data-voice={voice !== undefined && answered === undefined ? 'true' : undefined}>
            <textarea
              ref={answerRef}
              className={css.answer}
              rows={question.kind === 'free' ? 4 : 1}
              value={answered?.given ?? draft}
              disabled={answered !== undefined}
              placeholder={t(question.kind === 'free' ? 'quiz.freePlaceholder' : /\$|\\[a-zA-Z]|[√∫∑∏∂∞±]/.test(question.prompt) ? 'quiz.fillMathPlaceholder' : 'quiz.fillPlaceholder')}
              onChange={event => { onDraft(event.target.value) }}
            />
            {voice !== undefined && answered === undefined && voiceSnapshot.phase === 'idle' && (
              <button
                type="button"
                className={css.voiceMic}
                aria-label={t('quiz.voiceStart')}
                title={t('quiz.voiceStart')}
                disabled={submitting}
                onClick={() => { setVoiceInserted(false); void voice.start() }}
              ><IconMicrophone size={18} /></button>
            )}
            {voice !== undefined && answered === undefined && (
              <div className={css.answerVoiceBar}>
                <VoiceInputBar
                  voice={voice}
                  labels={{
                    cancel: t('quiz.voiceCancel'), done: t('quiz.voiceDone'), retry: t('quiz.voiceRetry'),
                    discard: t('quiz.voiceDiscard'), transcribing: t('quiz.voiceTranscribing'), failed: t('quiz.voiceFailed'),
                  }}
                  errorText={voiceSnapshot.error === undefined ? undefined : t(voiceErrorKey(voiceSnapshot.error))}
                />
              </div>
            )}
          </div>
          {profile.math && <AnswerPreview text={answered?.given ?? draft} t={t} />}
          {voice !== undefined && answered === undefined && (
            <>
              {voiceInserted && voiceSnapshot.phase === 'idle' && (
                <div className={css.voiceInserted}>
                  <span>{t('quiz.voiceInserted')}</span>
                  <button type="button" onClick={() => { onDraftRef.current(beforeVoice.current); setVoiceInserted(false) }}>{t('quiz.voiceUndo')}</button>
                </div>
              )}
              {voiceSnapshot.phase === 'idle' && voiceSnapshot.error !== undefined && (
                <div className={css.notice} role="alert">{t(voiceErrorKey(voiceSnapshot.error))}</div>
              )}
            </>
          )}
        </>
      )}
      {question.kind !== 'choice' && mode === 'handwriting' && answered === undefined && (
        <>
          <HandwritingEditor
            cacheInk
            preservePaper
            document={editingDocument}
            readOnly={submitting}
            onChange={value => {
              if (submitError !== undefined) setSubmitError(undefined)
              onHandwritingDraft(value)
            }}
            onStrokeActivityChange={active => { onStrokeActivity(question.id, active) }}
          />
          {hasHandwritingContent(handwritingDraft) && <div className={css.muted} role="status">{t(draftSaveFailed ? 'quiz.localDraftFailed' : 'quiz.localDraft')}</div>}
        </>
      )}
      {answered?.handwriting !== undefined && <HandwritingPreview document={answered.handwriting} />}
      {submitError !== undefined && <div className={css.notice} role="alert">{submitError}</div>}
      {answered !== undefined && answered.void !== true && (
        <div className={css.feedback}>
          {answered.pass === true && <strong className={css.ok}>{answered.overruled === true ? t('quiz.overruled') : t('quiz.right')}</strong>}
          {answered.pass === false && <strong className={css.bad}><MathText text={t('quiz.wrong', { answer: correct >= 0 && question.options?.[correct] !== undefined ? `${String.fromCharCode(65 + correct)}. ${question.options[correct]}` : question.answer })} /></strong>}
          {answered.pass === undefined && answered.unsure === true && (
            <>
              <strong>{t('quiz.unsure')}</strong>
              <div className={css.muted}><MathText text={t('quiz.unsureKey', { answer: question.answer })} /></div>
            </>
          )}
          {answered.pass === undefined && answered.unsure !== true && <strong>{t(answered.handwriting === undefined ? 'quiz.coachJudges' : 'quiz.reviewWaiting')}</strong>}
          {answered.review !== undefined && <div className={css.answerReview} data-revision={answered.review.revision}>{answered.review.feedback}</div>}
          {question.explanation !== undefined && <div><MathText text={question.explanation} /></div>}
          {!quoteUpfront && question.evidence.quote !== undefined && <blockquote className={css.quote}>{question.evidence.quote}</blockquote>}
          {question.evidence.url !== undefined && <a className={css.link} href={question.evidence.url} target="_blank" rel="noreferrer">{t('quiz.source')}</a>}
          {question.kind === 'fill' && answered.handwriting === undefined && (answered.pass === false || answered.unsure === true || answered.overruled === true) && (
            <div>
              <button
                type="button"
                className={css.textButton}
                onClick={() => { onAnswer(answered.overruled === true ? (profile.fill === 'spelling' ? { given: answered.given, pass: false } : { given: answered.given, unsure: true }) : { given: answered.given, pass: true, overruled: true }) }}
              >{answered.overruled === true ? t('quiz.overruleUndo') : t('quiz.overrule')}</button>
            </div>
          )}
        </div>
      )}
      <div className={css.questionTools}>
        {question.kind !== 'choice' && answered === undefined && (
          <button
            type="button"
            className={css.secondary}
            disabled={submitting || (mode === 'handwriting' ? !hasHandwritingContent(handwritingDraft) : draft.trim() === '')}
            onClick={() => {
              void voice?.cancel()
              if (mode === 'keyboard') {
                const entry = question.kind === 'fill' ? judgeFillAnswer(profile, draft, question.answer) : { given: draft }
                runSubmission(() => onSubmitText(entry))
                return
              }
              if (onSubmitHandwriting === undefined) return
              runSubmission(onSubmitHandwriting)
            }}
          >{submitting ? t('quiz.submitting') : t('quiz.submit')}</button>
        )}
        {answered?.handwriting !== undefined && answered.void !== true && onReviewHandwriting !== undefined && (
          <button
            type="button"
            className={css.secondary}
            disabled={submitting}
            onClick={() => { runSubmission(onReviewHandwriting) }}
          >{submitting ? t('quiz.submitting') : t('quiz.reviewThis')}</button>
        )}
        {question.kind !== 'choice' && answered !== undefined && answered.void !== true && (answered.pass === undefined || answered.handwriting !== undefined) && onReopen !== undefined && (
          <button type="button" className={css.secondary} onClick={onReopen}>{t('quiz.editAnswer')}</button>
        )}
        <span className={css.spacer} />
        <button
          type="button"
          className={css.toolChip}
          data-done={explained === 'primed'}
          title={t(answered === undefined || answered.void === true ? 'quiz.explainBeforeHint' : 'quiz.explainHint')}
          onClick={() => { setExplained(onExplain() ? 'primed' : 'failed') }}
        >
          {explained === 'primed' ? <IconCheckOutlineMedium size={14} /> : <IconChatOutlineMedium size={14} />}
          {explained === 'primed' ? t('quiz.explainPrimed') : answered === undefined || answered.void === true ? t('quiz.explainBefore') : t('quiz.explain')}
        </button>
        <button
          type="button"
          className={css.toolChip}
          data-on={answered?.void === true}
          aria-pressed={answered?.void === true}
          title={t('quiz.voidHint')}
          onClick={() => { onAnswer({ ...(answered ?? {}), given: answered?.given ?? '', void: answered?.void !== true }) }}
        >
          <IconFlagOutlineMedium size={14} />
          {answered?.void === true ? t('quiz.unvoid') : t('quiz.void')}
        </button>
      </div>
      {explained === 'failed' && <div className={css.muted}>{t('notice.noConversation')}</div>}
    </section>
  )
}

/** Split hard input lines, but keep complete \begin…\end environments in one TeX render. */
function answerPreviewLines(text: string): readonly string[] {
  const lines: string[] = []
  let current = ''
  let environments = 0
  for (const source of text.split('\n')) {
    current += `${current === '' ? '' : '\n'}${source}`
    for (const match of source.matchAll(/\\(begin|end)\s*\{[^{}]+\}/g)) environments = Math.max(0, environments + (match[1] === 'begin' ? 1 : -1))
    if (environments === 0) { lines.push(current); current = '' }
  }
  if (current !== '' || lines.length === 0) lines.push(current)
  return lines
}

function BareAnswerLine({ line }: { line: string }): ReactNode {
  return <>{splitBareMath(line).map((part, at) => part.tex === undefined
    ? <span className={css.answerPreviewText} key={at}>{part.text}</span>
    : <Tex key={at} tex={part.tex} displayStyle />)}</>
}

/** The answer box's live math preview: delimited prose renders in place; bare input keeps its hard lines and renders each as display-style math. */
function AnswerPreview({ text, t }: { text: string; t: ViewProps['p']['t'] }): ReactNode {
  const delimited = splitMath(text).some(part => part.tex !== undefined)
  if (!delimited && !/\\[a-zA-Z]|[\w)\]}][\^_]\{?[\w-]/.test(text)) return null
  const bare = !delimited && !text.includes('$')
  return (
    <div className={css.answerPreview}>
      <span className={css.muted}>{t('quiz.preview')}</span>
      <span className={css.answerPreviewBody}>
        <span className={css.answerPreviewMath}>
          {bare
            ? answerPreviewLines(text).map((line, at) => <span className={css.answerPreviewLine} key={at}>{line.trim() === '' ? ' ' : <BareAnswerLine line={line} />}</span>)
            : <MathText text={text} displayStyle />}
        </span>
      </span>
    </div>
  )
}

/** The sitting's result: the score, what unlocked, how the cards moved — and the loop's next step, which rides the conversation from here (a retake of the misses or a fresh set), so the flow never dead-ends on the score. */
export function ResultView({ p, projectId, resourceId, result }: ViewProps & { projectId: string; resourceId: string | undefined; result: LibraryAssessResult }): ReactNode {
  const { t, actions } = p
  const [notice, setNotice] = useState<string | undefined>()
  const [review, setReview] = useState<string>()
  const reviewing = review === result.attempt.id && result.attempt.hasAnswerSnapshot === true
  const history = useLoad(async () => {
    const { attempts } = await value(p.listAttempts(projectId, undefined, result.attempt.assessmentId, result.attempt.id))
    return attempts.find(item => item.id === result.attempt.id)
  }, [projectId, result.attempt.id], reviewing)
  const snapshots = result.attempt.answers ?? (reviewing && history.data?.id === result.attempt.id ? history.data.answers : undefined)
  const percent = Math.round(result.attempt.ratio * 100)
  const passed = result.completed !== undefined
  // Flagged questions counted for nothing — say so once, right under the score.
  const voidedCount = result.attempt.verdicts.filter(verdict => verdict.void === true).length
  const assessmentId = result.attempt.assessmentId
  // The paper itself, for the retake's question list; a gone one hides the asks.
  const assessment = useLoad(
    () => assessmentId === undefined
      ? Promise.resolve(undefined)
      : outcome(p.getAssessment(projectId, assessmentId)).then(answer => answer.assessment, () => undefined),
    [projectId, assessmentId],
  )
  const isRetake = assessment.data?.type === 'retake'
  const questions = assessment.data?.type === 'quiz' || isRetake ? (assessment.data?.questions ?? []) : []
  const missedVerdicts = result.attempt.verdicts.filter(verdict => !verdict.pass && verdict.void !== true)
  // What is still open from this sitting, as retake keys (a retake's question points back at its origin).
  const missedKeys = missedVerdicts.flatMap(verdict => {
    const question = questions.find(candidate => candidate.id === verdict.task)
    if (question === undefined || assessmentId === undefined) return []
    return [question.origin === undefined ? `${assessmentId}:${question.id}` : `${question.origin.assessmentId}:${question.origin.questionId}`]
  })
  const counted = result.attempt.verdicts.filter(verdict => verdict.void !== true)
  const right = counted.filter(verdict => verdict.pass).length
  const stationId = assessment.data?.scope.nodeId
  const [retaking, setRetaking] = useState(false)

  const prime = (text: string): void => {
    void p.bindTarget(resourceId === undefined ? { projectId } : { projectId, resourceId })
    setNotice(p.primeConversation(text) ? t('notice.primed') : t('notice.noConversation'))
  }
  // 订正 in the sidebar: a retake paper over this sitting's misses (no coach needed).
  const retake = (): void => {
    if (missedKeys.length === 0 || retaking) return
    setRetaking(true)
    // A station's paper retakes on its station; a project-wide retake retakes across the project.
    void outcome(p.createRetake(projectId, stationId === undefined ? undefined : resourceId, stationId, missedKeys)).then(created => {
      actions.replace({ view: 'quiz', projectId, ...(resourceId === undefined ? {} : { resourceId }), quizId: created.assessment.id })
    }, (failure: unknown) => { setNotice(failure instanceof Error ? failure.message : String(failure)); setRetaking(false) })
  }
  const again = (): void => {
    if (assessmentId === undefined) return
    prime(t('prime.result.again', { quiz: assessmentId, percent: String(percent) }))
  }

  const nextId = result.unlocked[0]
  const canRetake = missedKeys.length > 0 && (isRetake || (stationId !== undefined && resourceId !== undefined))
  const retakePrimary = (isRetake || !passed) && canRetake
  const nextPrimary = passed && nextId !== undefined
  const againPrimary = !retakePrimary && !nextPrimary
  return (
    <>
      <PanelHeader title={t('result.title')} onBack={() => { actions.pop() }} backLabel={t('action.back')} moreLabel={t('action.more')} />
      <div className={css.body}>
        {isRetake ? (
          <section className={css.hero}>
            <div className={css.heroText}>
              <span className={css.big}>{t('result.retakeScore', { right: String(right), total: String(counted.length) })}</span>
              <span className={css.muted}>{t('result.retakeNote')}</span>
            </div>
          </section>
        ) : (
          <section className={css.hero}>
            <div className={css.heroText}>
              <span className={css.big}>{percent}%</span>
              <span className={css.muted}>{t('result.line', { pass: String(Math.round(result.passRatio * 100)) })}</span>
            </div>
            <strong className={passed ? css.ok : css.bad}>{passed ? t('result.passed') : t('result.notYet')}</strong>
          </section>
        )}
        {(result.pointChanges?.length ?? 0) > 0 && (
          <section className={css.section}>
            <h3 className={css.sectionTitle}>{t('result.points')}</h3>
            {result.pointChanges!.map(change => (
              <div key={change.pointId} className={css.moveRow}>
                <span>{t('result.pointTo', { title: change.title, state: t(`point.${change.to}`) })}</span>
                <span className={change.to === 'mastered' ? css.ok : change.to === 'weak' ? css.bad : css.muted}>{t(`point.${change.from}`)} → {t(`point.${change.to}`)}</span>
              </div>
            ))}
          </section>
        )}
        {voidedCount > 0 && <div className={css.muted}>{t('result.voided', { count: String(voidedCount) })}</div>}
        {result.attempt.hasAnswerSnapshot && !reviewing && (
          <button type="button" className={css.ghost} onClick={() => setReview(result.attempt.id)}>{t('result.answers')}</button>
        )}
        {reviewing && <StateLine loaded={history} t={t} />}
        {Object.keys(snapshots ?? {}).length > 0 && (
          <section className={css.section}>
            <h3 className={css.sectionTitle}>{t('result.answers')}</h3>
            {Object.entries(snapshots ?? {}).map(([questionId, answer]) => (
              <div key={questionId} className={css.answerSnapshot} data-answer={questionId}>
                <strong>{questions.find(question => question.id === questionId)?.prompt ?? questionId} · r{answer.revision}</strong>
                {answer.content.kind === 'handwriting'
                  ? <HandwritingPreview document={normalizeHandwritingDocument(answer.content.document)} />
                  : <p className={css.answerSnapshotText}>{answer.content.text}</p>}
              </div>
            ))}
          </section>
        )}
        {result.cardUpdates.length > 0 && (
          <section className={css.section}>
            <h3 className={css.sectionTitle}>{t('result.cards')}</h3>
            {result.cardUpdates.map(update => (
              <div key={update.id} className={css.moveRow}>
                <span>{update.term}</span>
                <span className={update.created === true ? css.bad : update.mastery.box > 0 ? css.ok : css.bad}>
                  {update.created === true ? t('result.cardNew') : update.mastery.box > 0 ? t('result.cardUp') : t('result.cardBack')}
                </span>
              </div>
            ))}
          </section>
        )}
        {notice !== undefined && <div className={css.notice}>{notice}</div>}
        <div className={css.actions}>
          {nextId !== undefined && resourceId !== undefined && (
            <button type="button" className={nextPrimary ? css.primary : css.secondary} onClick={() => { actions.replace({ view: 'node', projectId, resourceId, nodeId: nextId, tab: 'guide' }) }}>{t('result.next')}</button>
          )}
          {canRetake && (
            <button type="button" className={retakePrimary ? css.primary : css.secondary} disabled={retaking} onClick={retake}>{t(isRetake ? 'result.retakeRest' : 'result.retake', { count: String(missedKeys.length) })}</button>
          )}
          {assessmentId !== undefined && !isRetake && (
            <button type="button" className={againPrimary ? css.primary : css.secondary} onClick={again}>{t('result.again')}</button>
          )}
          {isRetake && stationId !== undefined && resourceId !== undefined && (
            <button type="button" className={retakePrimary ? css.secondary : css.primary} onClick={() => { actions.replace({ view: 'node', projectId, resourceId, nodeId: stationId, tab: 'quiz' }) }}>{t('result.toStation')}</button>
          )}
          {resourceId !== undefined && (
            <button type="button" className={css.ghost} onClick={() => { actions.replace({ view: 'resource', projectId, resourceId }) }}>{t('result.toPath')}</button>
          )}
          {resourceId === undefined && (
            <button type="button" className={css.ghost} onClick={() => { actions.replace({ view: 'project', projectId }) }}>{t('result.toPath')}</button>
          )}
        </div>
      </div>
    </>
  )
}

/** Days until the next review for a rating. */
function nextDays(card: LibraryCard, rating: LibraryReviewRating): number {
  const box = rating === 'forgot' ? 0 : rating === 'fuzzy' ? card.mastery.box : Math.min(card.mastery.box + 1, 5)
  return LEITNER_INTERVAL_DAYS[Math.min(box, LEITNER_INTERVAL_DAYS.length - 1)]!
}

type ReviewCard = LibraryCard & { projectId: string }

/** One completed card in the round. */
interface Outcome {
  readonly card: ReviewCard
  readonly rating?: LibraryReviewRating
  readonly mastered?: true
}

/** Due review and custom practice share one plain flashcard flow. */
export function ReviewView({ p, projectId, station, practice: practiceQuery }: ViewProps & {
  projectId?: string
  station?: import('../../types.ts').LibraryStationRef
  practice?: Omit<LibraryCardQuery, 'projectId'>
}): ReactNode {
  const { t, actions } = p
  const practiceKey = JSON.stringify(practiceQuery ?? null)
  const loaded = useLoad(async () => {
    if (practiceQuery !== undefined && projectId !== undefined) {
      const result = await value(p.listCards({ ...practiceQuery, projectId, status: 'active' }))
      return { cards: result.cards.map(card => ({ ...card, projectId })) }
    }
    return value(p.dueCards(projectId, station))
  }, [projectId, station?.resourceId, station?.nodeId, practiceKey])
  const [queue, setQueue] = useState<ReviewCard[] | undefined>()
  const [practice, setPractice] = useState(practiceQuery !== undefined)
  const [at, setAt] = useState(0)
  const [combo, setCombo] = useState(0)
  const [best, setBest] = useState(0)
  const [outcomes, setOutcomes] = useState<Outcome[]>([])
  const [error, setError] = useState<string | undefined>()
  const cards = queue ?? loaded.data?.cards ?? []
  const card = cards[at]

  const settling = useRef<number | undefined>(undefined)
  const advance = (result: Outcome): void => {
    if (result.mastered !== true) {
      const nextCombo = result.rating === 'forgot' ? 0 : combo + 1
      setCombo(nextCombo)
      setBest(Math.max(best, nextCombo))
    }
    setOutcomes(previous => [...previous, result])
    setAt(at + 1)
  }
  const settle = (rating: LibraryReviewRating): void => {
    if (card === undefined || settling.current === at) return
    settling.current = at
    if (practice) { advance({ card, rating }); return }
    void outcome(p.reviewCard(card.projectId, card.id, rating)).then(() => { advance({ card, rating }) }, (failure: unknown) => { settling.current = undefined; setError(String(failure)) })
  }
  const master = (): void => {
    if (card === undefined || settling.current === at) return
    settling.current = at
    void outcome(p.editCard(card.projectId, card.id, { status: 'mastered' })).then(() => { advance({ card, mastered: true }) }, (failure: unknown) => { settling.current = undefined; setError(String(failure)) })
  }

  const again = (): void => {
    settling.current = undefined
    const missed = outcomes.filter(entry => entry.rating === 'forgot').map(entry => entry.card)
    setQueue(missed)
    setPractice(true)
    setAt(0)
    setCombo(0)
    setOutcomes([])
  }

  return (
    <>
      <PanelHeader
        title={cards.length === 0
          ? t(practice ? 'practice.title' : 'review.title')
          : card === undefined
            ? t(practice ? 'review.practiceSummaryTitle' : 'review.summaryTitle')
            : t(practice ? 'review.practiceProgress' : 'review.progress', { at: String(at + 1), total: String(cards.length) })}
        onBack={() => { actions.pop() }}
        backLabel={t('action.back')}
        actions={[]}
        moreLabel={t('action.more')}
      />
      <div className={css.body}>
        <StateLine loaded={loaded} t={t} />
        {card !== undefined && (
          <div className={css.reviewHead}>
            <div className={css.progress} aria-hidden="true"><i style={{ width: `${Math.round((at / cards.length) * 100)}%` }} /></div>
            <span className={css.combo} data-hot={combo >= 3 ? 'true' : 'false'}>{t('review.combo', { count: String(combo) })}</span>
          </div>
        )}
        {loaded.data !== undefined && cards.length === 0 && (
          <div className={css.empty}><div className={css.emptyTitle}>{t(practice ? 'review.practiceNothing' : 'review.nothing')}</div><button type="button" className={css.secondary} onClick={() => { actions.pop() }}>{t('action.back')}</button></div>
        )}
        {card !== undefined && <FlipCard key={`${card.id}-${at}`} p={p} card={card} practice={practice} resourceId={station?.resourceId} onRate={settle} onMaster={master} />}
        {loaded.data !== undefined && cards.length > 0 && card === undefined && (
          <Summary p={p} outcomes={outcomes} best={best} practice={practice} onAgain={again} onDone={() => { actions.pop() }} />
        )}
        {error !== undefined && <div className={css.error}>{error}</div>}
      </div>
    </>
  )
}

/** The only practice form: front, flip, self-rate. */
function FlipCard({ p, card, practice, resourceId, onRate, onMaster }: { p: ViewProps['p']; card: ReviewCard; practice: boolean; resourceId: string | undefined; onRate: (rating: LibraryReviewRating) => void; onMaster: () => void }): ReactNode {
  const { t } = p
  const [flipped, setFlipped] = useState(false)
  const [notice, setNotice] = useState<string | undefined>()
  const sentence = card.contexts.length === 0 ? undefined : card.contexts[card.mastery.streak % card.contexts.length]!.sentence
  const askCoach = (): void => {
    void p.bindTarget(resourceId === undefined ? { projectId: card.projectId } : { projectId: card.projectId, resourceId })
    const text = flipped
      ? t('prime.reviewCardAfter', { term: card.term, gloss: card.gloss })
      : t('prime.reviewCardBefore', { term: card.term })
    setNotice(p.primeConversation(text) ? t('notice.primed') : t('notice.noConversation'))
  }
  return (
    <section className={css.flash}>
      <div className={css.flashFront} data-flipped={flipped ? 'true' : 'false'}>
        <div className={css.flashLabel}>{t('cards.front')}</div>
        <div className={css.flashSentence}>{card.flash ? <MathText text={card.term} /> : sentence === undefined ? <MathText text={card.term} /> : <Highlight sentence={sentence} term={card.term} />}</div>
        {!flipped && <div className={css.muted}>{card.flash ? null : card.kind === 'word' ? t('review.askWord', { term: card.term }) : t('review.askConcept', { term: card.term })}</div>}
        {flipped && (
          <>
            <div className={css.flashDivider} />
            <div className={css.flashBack}>
              <div className={css.flashLabel}>{t('cards.back')}</div>
              <strong><MathText text={card.gloss} /></strong>
              {card.userGloss !== undefined && <div className={css.muted}>{t('cards.userGloss', { gloss: card.userGloss })}</div>}
            </div>
          </>
        )}
      </div>
      {!flipped
        ? <button type="button" className={css.secondary} onClick={() => { setFlipped(true) }}>{t('review.flip')}</button>
        : (
          <div className={css.rate}>
            {(['forgot', 'fuzzy', 'recalled'] as const).map(rating => (
              <button key={rating} type="button" className={css.rateButton} data-rating={rating} onClick={() => { onRate(rating) }}>
                <span>{t(`review.${rating}`)}</span>
                <span className={css.muted}>{t(practice ? 'review.roundRating' : 'review.inDays', practice ? {} : { days: String(nextDays(card, rating)) })}</span>
              </button>
            ))}
          </div>
        )}
      <div className={css.reviewTools}>
        <button type="button" className={css.textButton} onClick={askCoach}><IconChatOutlineMedium size={14} />{t('action.askCoach')}</button>
        {flipped && <button type="button" className={css.textButton} onClick={onMaster}>{t('review.markMastered')}</button>}
      </div>
      {notice !== undefined && <div className={css.notice}>{notice}</div>}
      {practice && <div className={css.reviewModeNote}>{t('review.practiceNote')}</div>}
    </section>
  )
}

/** The round's summary: facts only — no score, no XP. */
function Summary({ p, outcomes, best, practice, onAgain, onDone }: { p: ViewProps['p']; outcomes: readonly Outcome[]; best: number; practice: boolean; onAgain: () => void; onDone: () => void }): ReactNode {
  const { t } = p
  const rated = outcomes.filter(entry => entry.mastered !== true)
  const right = rated.filter(entry => entry.rating !== 'forgot')
  const up = outcomes.filter(entry => entry.rating === 'recalled')
  const steady = outcomes.filter(entry => entry.rating === 'fuzzy')
  const missed = outcomes.filter(entry => entry.rating === 'forgot')
  const mastered = outcomes.filter(entry => entry.mastered === true)
  return (
    <section className={css.summary}>
      <div className={css.row}><span className={css.big}>{right.length}/{rated.length}</span><span className={css.muted}>{t('review.summaryLine', { best: String(best) })}</span></div>
      {practice && <div className={css.muted}>{t('review.practiceNote')}</div>}
      {missed.length > 0 && (
        <div className={css.section}>
          <h3 className={css.sectionTitle}>{t(practice ? 'review.stillMissed' : 'review.backTomorrow', { count: String(missed.length) })}</h3>
          <div className={css.chips}>{missed.map(entry => <span key={entry.card.id} className={css.chip} data-tone="weak">{entry.card.term}</span>)}</div>
        </div>
      )}
      {mastered.length > 0 && (
        <div className={css.section}>
          <h3 className={css.sectionTitle}>{t('review.masteredCount', { count: String(mastered.length) })}</h3>
          <div className={css.chips}>{mastered.slice(0, 12).map(entry => <span key={entry.card.id} className={css.chip} data-tone="photo">{entry.card.term}</span>)}</div>
        </div>
      )}
      {!practice && up.length > 0 && (
        <div className={css.section}>
          <h3 className={css.sectionTitle}>{t('review.movedUp', { count: String(up.length) })}</h3>
          <div className={css.chips}>{up.slice(0, 12).map(entry => <span key={entry.card.id} className={css.chip} data-tone="photo">{entry.card.term}</span>)}</div>
        </div>
      )}
      {!practice && steady.length > 0 && (
        <div className={css.section}>
          <h3 className={css.sectionTitle}>{t('review.steady', { count: String(steady.length) })}</h3>
          <div className={css.chips}>{steady.slice(0, 12).map(entry => <span key={entry.card.id} className={css.chip}>{entry.card.term}</span>)}</div>
        </div>
      )}
      <div className={css.actions}>
        {missed.length > 0 && <button type="button" className={css.primary} onClick={onAgain}>{t('review.again', { count: String(missed.length) })}</button>}
        <button type="button" className={css.secondary} onClick={onDone}>{t('review.done.back')}</button>
      </div>
    </section>
  )
}
