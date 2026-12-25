/**
 * A member's question card ('room-question' keyed renderer): the questions a
 * CLI member asked through its bridge's `ask_user_question`, answered by
 * picking — one option (or several on a multi-pick question) plus an optional
 * 其他 free-text line — instead of a numbered list in the member's reply that
 * the human answers by typing. Submitting resolves the member's waiting call;
 * the card then folds to the given answers. When the call ended unanswered
 * (a timeout, or a restart took the member's process) the card stays
 * answerable — the answers then reach the member as a new message (已补答);
 * only a consent gate (room_help's 允许/不允许) folds to 已过期 for good.
 */
import { useEffect, useRef, useSyncExternalStore, useState, type CSSProperties, type ReactNode } from 'react'
import type { RoomAsk, RoomQuestionAnswer } from '../types.ts'
import { memberColor } from './member-color.ts'
import type { RoomQuestionViewProps } from './slots.ts'
import css from './RoomQuestionView.module.css'
import { RoomSegmentView } from './RoomSegmentView.tsx'
import { ANSWER_BY_MESSAGE_PREFIX } from './round-segments.ts'

/** One question's draft: picked option labels and the 其他 text. */
interface Draft {
  readonly selected: readonly string[]
  readonly custom: string
}

/** Where a question card sits: inside the asker's round (its reply) instead of a chat row of its own; `mid` = the split point was not found. */
type QuestionPlacement = { readonly inline?: { readonly mid?: boolean; readonly segment?: boolean } | undefined }

/**
 * The question card. A question asked in a member's round, given the round
 * face, is that round's card up to the question (RoomSegmentView, E1).
 */
export function RoomQuestionView(props: RoomQuestionViewProps & QuestionPlacement): ReactNode {
  if (props.inline === undefined && props.segment !== undefined && props.node.data.runId !== undefined) return <RoomSegmentView {...props} segment={props.segment} />
  return <QuestionCard {...props} />
}

function QuestionCard({ node, answerQuestion, inline, t }: RoomQuestionViewProps & QuestionPlacement): ReactNode {
  const data = node.data
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const pending = data.state === 'pending'
  // An expired question still takes an answer; an expired consent gate does not.
  const lateOpen = data.state === 'cancelled' && data.consent !== true
  const open = pending || lateOpen
  const draftOf = (id: string): Draft => drafts[id] ?? { selected: [], custom: '' }
  const setDraft = (id: string, next: Draft): void => { setDrafts(current => ({ ...current, [id]: next })) }
  const answered = (id: string): boolean => draftOf(id).selected.length > 0 || draftOf(id).custom.trim() !== ''
  const complete = data.questions.every(question => answered(question.id))

  const pick = (id: string, label: string, multi: boolean): void => {
    const draft = draftOf(id)
    const has = draft.selected.includes(label)
    setDraft(id, { ...draft, selected: multi ? (has ? draft.selected.filter(entry => entry !== label) : [...draft.selected, label]) : (has ? [] : [label]) })
  }
  const submit = async (): Promise<void> => {
    if (busy || !complete) return
    setBusy(true)
    try {
      const answers: RoomQuestionAnswer[] = data.questions.map((question) => {
        const draft = draftOf(question.id)
        const custom = draft.custom.trim()
        return { id: question.id, selected: draft.selected, ...custom === '' ? {} : { custom } }
      })
      setError(await answerQuestion(data.questionId, answers))
    } finally { setBusy(false) }
  }
  /** The folded answer text of one question. */
  const answerText = (id: string): string => {
    const answer = data.answers?.find(entry => entry.id === id)
    return [...answer?.selected ?? [], ...answer?.custom === undefined ? [] : [answer.custom]].join('；')
  }

  // On a round's question card (E1) an answered question reads as the
  // prototype's 问 + 答: 「问了你 · ✓ 已回答」, the 你 chip and the answer in bold
  // (or 「用下面这条消息回答了」 when the human answered by message).
  const asSegment = inline?.segment === true && data.state === 'answered'
  const status = !pending && (asSegment
    ? <span className={`${css.status} ${css.statusDone}`}>{t(data.late === true ? 'question.answeredLate' : 'segment.answered')}</span>
    : <span className={css.status}>{t(data.state === 'answered' ? (data.late === true ? 'question.answeredLate' : 'question.answered') : lateOpen ? 'question.lateOpen' : 'question.cancelled')}</span>)
  /** One question's answer on a round's question card. */
  const answerRow = (id: string): ReactNode => {
    const answer = data.answers?.find(entry => entry.id === id)
    const byMessage = answer?.custom?.startsWith(ANSWER_BY_MESSAGE_PREFIX) === true
    if (byMessage && answer?.selected.length === 0) return <div className={css.answerRow}><span className={css.who} aria-hidden>{t('segment.you')}</span><b>{t('segment.byMessage')}</b></div>
    const text = answerText(id)
    return text === '' ? null : <div className={css.answerRow}><span className={css.who} aria-hidden>{t('segment.you')}</span><b>{text}</b></div>
  }
  const body = (
    <>
        {data.questions.map((question) => {
          const multi = question.multiSelect === true
          const draft = draftOf(question.id)
          return (
            <fieldset key={question.id} className={css.question} disabled={!open || busy}>
              <legend className={css.prompt}>
                {question.header !== undefined && <span className={css.chip}>{question.header}</span>}
                <span>{question.question}</span>
                {open && multi && <span className={css.hint}>{t('question.multi')}</span>}
              </legend>
              {open ? (
                <>
                  {(question.options ?? []).map(option => (
                    <label key={option.label} className={css.option} data-picked={draft.selected.includes(option.label)}>
                      <input
                        type={multi ? 'checkbox' : 'radio'}
                        name={`${data.questionId}-${question.id}`}
                        checked={draft.selected.includes(option.label)}
                        onChange={() => { pick(question.id, option.label, multi) }}
                        onClick={(event) => {
                          // A picked radio unpicks on a second click (the draft allows none).
                          if (!multi && draft.selected.includes(option.label)) { event.preventDefault(); pick(question.id, option.label, multi) }
                        }}
                      />
                      <span className={css.optionText}>
                        <span className={css.optionLabel}>{option.label}</span>
                        {option.description !== undefined && <span className={css.optionDescription}>{option.description}</span>}
                      </span>
                    </label>
                  ))}
                  <input
                    className={css.other}
                    value={draft.custom}
                    aria-label={t('question.other')}
                    placeholder={(question.options ?? []).length > 0 ? `${t('question.other')}：${t('question.otherPlaceholder')}` : t('question.otherPlaceholder')}
                    onChange={(event) => { setDraft(question.id, { ...draft, custom: event.target.value }) }}
                  />
                </>
              ) : data.state === 'answered' && (
                asSegment ? answerRow(question.id) : <div className={css.answer}>{t('question.answer', { answer: answerText(question.id) })}</div>
              )}
            </fieldset>
          )
        })}
        {open && (
          <div className={css.actions}>
            {error !== undefined && <span className={css.error}>{error}</span>}
            <button type="button" className={css.submit} disabled={!complete || busy} onClick={() => { void submit() }}>{t('question.submit')}</button>
          </div>
        )}
    </>
  )
  // Inside the round: no avatar of its own (the round's card has it); the
  // head says who is waiting, or that it was asked here.
  if (inline !== undefined) {
    return (
      <div className={css.inline} data-state={lateOpen ? 'late' : data.state} data-ask-id={data.questionId}>
        <div className={css.inlineHead}>
          <span>{pending ? t('question.waiting', { member: data.member }) : t(asSegment ? 'segment.asked' : 'question.asked')}{inline.mid === true ? ` · ${t('question.midRound')}` : ''}</span>
          {status}
        </div>
        {body}
      </div>
    )
  }
  return (
    <div className={css.row} data-state={lateOpen ? 'late' : data.state} data-ask-id={data.questionId} style={{ '--member-color': memberColor(data.member) } as CSSProperties}>
      <span className={css.avatar} aria-hidden>{data.member.slice(0, 1).toUpperCase()}</span>
      <div className={css.card}>
        <div className={css.head}>
          <span className={css.title}>{t('question.title', { member: data.member })}</span>
          {status}
        </div>
        {body}
      </div>
    </div>
  )
}

/** Session-scoped first-contact cards. The shared feed contains IDs only. */
export interface ConsentFeed {
  subscribe(notify: () => void): () => void
  current(): string
  read(): Promise<readonly RoomAsk[]>
  answer: RoomQuestionViewProps['answerQuestion']
}

type ConsentProps = { consent: ConsentFeed, t: RoomQuestionViewProps['t'] }

/** Outside the turn timeline, so the user need never expand a tool call to give consent. */
export function ConsentDock({ consent, t }: ConsentProps) {
  const ids = useSyncExternalStore(consent.subscribe, consent.current)
  const [asks, set] = useState<readonly RoomAsk[]>([])
  const feed = useRef(consent)
  feed.current = consent
  useEffect(() => {
    if (!ids) { set([]); return }
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      try {
        const rows = await feed.current.read()
        if (!stopped) set(rows.filter(a => a.consent && a.state === 'pending' && a.questions.length === 1 &&
          a.questions[0]?.id === 'help' && ids.split(',').includes(a.id)))
      } catch {
        if (!stopped) retry = setTimeout(read, 4000)
      }
    }
    void read()
    return () => { stopped = true; clearTimeout(retry) }
  }, [ids])
  const ask = asks.find(row => ids.split(',').includes(row.id))
  return ask ? <ConsentCard key={ask.id} ask={ask} consent={consent} t={t}
    done={() => set(current => current.filter(item => item.id !== ask.id))} /> : null
}

function ConsentCard({ ask, t, consent, done }: ConsentProps & { ask: RoomAsk, done(): void }) {
  const sending = useRef(false)
  const [busy, wait] = useState(false)
  const [error, warn] = useState<string>()
  async function answer(label: '允许' | '不允许') {
    if (sending.current || !consent.current().split(',').includes(ask.id)) return
    sending.current = true
    wait(true)
    const message = await consent.answer(ask.id, [{ id: 'help', selected: [label] }]).catch(() => t('composer.error.generic'))
    if (!message) { done(); return }
    warn(message)
    sending.current = false
    wait(false)
  }
  return <section role="region" aria-label={t('consent.title')} className={css.consent} aria-live="polite">
    <strong>{t('consent.title')}</strong>
    <div className={css.request}>{ask.questions[0]?.question}</div>
    <small>{t('consent.note')}</small>
    {error && <span role="alert" className={css.error}>{error}</span>}
    <div className={css.actions}>
      <button type="button" className={css.decline} disabled={busy} onClick={() => void answer('不允许')}>{t('consent.decline')}</button>
      <button type="button" className={css.submit} disabled={busy} onClick={() => void answer('允许')}>{t('consent.allow')}</button>
    </div>
  </section>
}
