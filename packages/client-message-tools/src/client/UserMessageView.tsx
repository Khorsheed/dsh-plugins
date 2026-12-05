/**
 * Shadow user-message renderer (keys 'user' and 'steering', priority -1; also
 * the plugin's own 'message-tools-edited' and 'message-tools-restored' rows):
 * a visual clone of the official bubble chrome — ui-conversation ships no
 * public components, so the structure is replicated against ui-primitives
 * platform modules — plus the copy/edit/withdraw action row and the
 * 「已编辑」/「已恢复」labels. Attached images render through the host's
 * gallery surface (see message-images.ts): the pre-0.2.1 `renderMessageImages`
 * owner prop when the host still passes it, otherwise the root-scoped
 * `conversation.images.content` factory. File attachments use the official
 * file-card layout in the same ordered attachment row. User messages inside a
 * withdrawn span render nothing; the withdrawal divider marks the spot. A long message
 * folds behind a fade; a small chevron seated in the bubble's bottom-right
 * corner expands / collapses it (see fold.ts).
 */
import { Fragment, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { shallowEqual } from '@deepseek-ai/dsh-client-store'
import type { UserMessageNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import { Button, fileExtension, FileTypeIcon, fileSizeText, JsonBlock, RiskConfirmation, Tooltip, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { IconCheckOutlineMedium, IconChevronDownOutlineMedium, IconCopyOutlineMedium, IconEditOutlineMedium } from './icons.tsx'
import { IconUndoOutlineMedium } from './icons-local.tsx'
import { foldHiddenRanges, isSeqHidden } from './withdrawn-node.ts'
import { chatHookOf, type ChatSlice } from './chat-hook.ts'
import { renderImageGallery } from './message-images.ts'
import { withdrawAndBackfill } from './withdraw-backfill.ts'
import { foldable, foldChoices, selectNewestUserSeq } from './fold.ts'
import { ModelChip, type ModelChipProps } from './ModelChip.tsx'
import type { UserMessageViewProps } from './slots.ts'
import css from './UserMessageView.module.css'

type Translate = UserMessageViewProps['t']
type UserImage = Extract<UserMessageNode['content'][number], { type: 'image' }>
type UserFile = Extract<UserMessageNode['content'][number], { type: 'file' }>
type UserAttachment =
  | { type: 'image'; image: { attachment: UserImage['attachment'] } }
  | { type: 'file'; file: UserFile['attachment'] }

/** Selector identity kept module-level so uSES memoization holds. */
function selectHiddenRanges(chat: ChatSlice): number[] {
  return foldHiddenRanges(chat.nodes.values())
}

/** Split user content into joined text, ordered attachments, and leftover blocks. */
function contentParts(content: readonly unknown[]): {
  text: string
  attachments: UserAttachment[]
  rest: unknown[]
} {
  const texts: string[] = []
  const attachments: UserAttachment[] = []
  const rest: unknown[] = []
  for (const block of content) {
    const b = block as { type?: string; text?: string; attachment?: unknown }
    if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text)
    else if (b.type === 'image' && b.attachment !== undefined) {
      attachments.push({ type: 'image', image: { attachment: (b as UserImage).attachment } })
    } else if (b.type === 'file' && b.attachment !== undefined) {
      attachments.push({ type: 'file', file: (b as UserFile).attachment })
    } else rest.push(block)
  }
  return { text: texts.join(''), attachments, rest }
}

/** The host's canonical session mention, `@[title](dsh-session:…)` (the @ menu's session chip, sent as text). */
const SESSION_MENTION = /@\[((?:\\.|[^\\\]\n])+)\]\(dsh-session:[^)\s]+\)/gu

/**
 * The fallback for hosts without the official user-text factory: a session
 * mention shows as a chip with its title (the host's own user-text rule does
 * the same); the rest of the text keeps the token projection.
 */
function projectUserText(text: string): ReactNode {
  const parts: ReactNode[] = []
  let cursor = 0
  for (const match of text.matchAll(SESSION_MENTION)) {
    if (match.index > cursor) parts.push(<Fragment key={`t${cursor}`}>{projectTokens(text.slice(cursor, match.index))}</Fragment>)
    const label = match[1]!.replace(/\\(.)/gu, '$1')
    parts.push(<span key={`s${match.index}`} className={css.refChip} data-ref-chip="session" title={label}>@{label}</span>)
    cursor = match.index + match[0].length
  }
  if (parts.length === 0) return projectTokens(text)
  if (cursor < text.length) parts.push(<Fragment key={`t${cursor}`}>{projectTokens(text.slice(cursor))}</Fragment>)
  return <>{parts}</>
}

/** The user-text Facts a host user node carries (absent on message-tools' own node kinds). */
function userTextFacts(data: object): { sessionLabels?: readonly string[]; skillNames?: readonly string[] } {
  const { referenceLabels, skillNames } = data as { referenceLabels?: readonly string[]; skillNames?: readonly string[] }
  return {
    ...referenceLabels === undefined ? {} : { sessionLabels: referenceLabels },
    ...skillNames === undefined ? {} : { skillNames },
  }
}

/** Plaintext `/name` and `@name` word-boundary tokens decorate as chips; the logged text stays the truth. */
function projectTokens(text: string): ReactNode {
  const re = /(^|\s)([/@][\w-]+)(?=\s|$)/g
  const parts: ReactNode[] = []
  let cursor = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    /* v8 ignore next -- the `(^|\s)` group always participates in a match, so m[1] is never undefined. */
    const tokenStart = m.index + (m[1]?.length ?? 0)
    /* v8 ignore next -- the token group always participates in a match, so m[2] is never undefined. */
    const label = m[2] ?? ''
    // Plain runs render through the local text-run block (the official
    // `MessageText` primitive was retired in host 0.1.5; `.textRun` keeps its
    // exact metrics).
    if (tokenStart > cursor) parts.push(<div key={cursor} className={css.textRun}>{text.slice(cursor, tokenStart)}</div>)
    parts.push(
      <span key={tokenStart} className={css.refChip} data-ref-chip={label.startsWith('@') ? 'subagent' : 'skill'}>
        {label}
      </span>,
    )
    cursor = tokenStart + label.length
  }
  if (parts.length === 0) return <div className={css.textRun}>{text}</div>
  if (cursor < text.length) parts.push(<div key={cursor} className={css.textRun}>{text.slice(cursor)}</div>)
  return <>{parts}</>
}

/** Copy action: the copy icon swaps to a short-lived check after a successful write. */
function CopyButton({ text, t }: { text: string; t: Translate }): ReactNode {
  const [copied, setCopied] = useState(false)
  const pending = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const epoch = useRef(0)
  useEffect(() => () => {
    epoch.current += 1
    pending.current = false
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])
  const onCopy = (): void => {
    if (copied || pending.current) return
    const current = ++epoch.current
    pending.current = true
    void writeClipboard(text).then((ok) => {
      if (current !== epoch.current) return
      pending.current = false
      if (!ok) return
      setCopied(true)
      timer.current = setTimeout(() => {
        timer.current = null
        setCopied(false)
      }, 1000)
    })
  }
  return (
    <Tooltip label={copied ? t('copied') : t('copy')} side="bottom">
      <button type="button" className={css.action} aria-label={copied ? t('copied') : t('copy')} onClick={onCopy}>
        {copied ? <IconCheckOutlineMedium /> : <IconCopyOutlineMedium />}
      </button>
    </Tooltip>
  )
}

/** Cap for the auto-grown edit box height; longer text scrolls inside it. */
const EDITOR_MAX_HEIGHT = 240

/**
 * Inline editor (MessageEditBox structure): the textarea is backfilled with
 * the true original text and auto-grows to its content, capped so a long
 * message scrolls inside instead of pushing the row's anchor. The model chip
 * waits for the target's historical route; no native request evidence means
 * no chip, as when an external CLI member owns generation.
 */
function InlineEditor({ initial, busy, t, onSave, onCancel, models, targetSeq, loadEditModel }: {
  initial: string
  busy: boolean
  t: Translate
  onSave: (text: string, selection: ModelSelection | null) => void
  onCancel: () => void
  /** Shared catalog wiring; undefined when ui-model-selection is not composed. */
  models: Omit<ModelChipProps, 'selection' | 'onSelection' | 'disabled'> | undefined
  targetSeq: number
  loadEditModel: (targetSeq: number) => Promise<ModelSelection | null>
}): ReactNode {
  const [draft, setDraft] = useState(initial)
  const [selection, setSelection] = useState<ModelSelection | null>(null)
  const [resolvingModel, setResolvingModel] = useState(models !== undefined)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const autoGrow = (): void => {
    const el = inputRef.current
    /* v8 ignore next -- the textarea ref is attached before the mount/change effects run. */
    if (el === null) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, EDITOR_MAX_HEIGHT)}px`
  }
  // Grow once on mount (the backfilled text may exceed the default height)
  // and on every edit; the cap keeps the box bounded.
  useEffect(autoGrow, [])
  const modelsAvailable = models !== undefined
  useEffect(() => {
    if (!modelsAvailable) return
    let live = true
    const settle = (route: ModelSelection | null): void => {
      if (!live) return
      setSelection(route)
      setResolvingModel(false)
    }
    void loadEditModel(targetSeq).then(settle, () => { settle(null) })
    return () => { live = false }
  }, [loadEditModel, modelsAvailable, targetSeq])
  const save = (): void => {
    if (draft.trim() === '' || resolvingModel) return
    onSave(draft, selection)
  }
  return (
    <div className={css.editor} data-message-tools-edit-box>
      <textarea
        ref={inputRef}
        className={css.editorInput}
        value={draft}
        aria-label={t('editor.aria')}
        placeholder={t('editor.placeholder')}
        disabled={busy}
        rows={1}
        onChange={(event) => {
          setDraft(event.currentTarget.value)
          autoGrow()
        }}
      />
      <div className={css.editorActions}>
        <div className={css.editorTrailing}>
          {models !== undefined && !resolvingModel && selection !== null && (
            <ModelChip {...models} selection={selection} onSelection={setSelection} disabled={busy} />
          )}
        </div>
        <div className={css.editorButtons}>
          <Button variant="outline" disabled={busy} onClick={onCancel}>{t('cancel')}</Button>
          <Button variant="primary" disabled={busy || resolvingModel || draft.trim() === ''} onClick={save}>
            {t('editor.save')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** The shadowed user-message view: bubble plus copy/edit/withdraw actions. */
export const UserMessageView = memo(function UserMessageView({
  node, renderMessageImages, loadImage, renderFactorySlot, t, editMessage, withdrawMessage, backfillDraft, foldScope, userTextAvailable,
  useModelDirectory, modelsAvailable, loadModels, loadEditModel, selectModel,
  ...standard
}: UserMessageViewProps): ReactNode {
  // Chat data lives in the `useChat` session standard prop on host 0.1.2
  // (the helper degrades to the frozen empty snapshot without it).
  const useChat = chatHookOf(standard as Pick<UserMessageViewProps, 'useChat'>)
  const ranges = useChat(selectHiddenRanges, shallowEqual)
  const newestUserSeq = useChat(selectNewestUserSeq)
  const currentModel = useModelDirectory(snapshot => snapshot.current)
  // The human's own choice for this message (remembered), else the default.
  const [chosen, setChosen] = useState<boolean | undefined>(() => foldChoices.read(foldScope)[String(node.data.seq)])
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<'edit' | 'withdraw' | null>(null)
  const data = node.data
  if (isSeqHidden(ranges, data.seq)) return null

  const { text, attachments, rest } = contentParts(data.content)
  const truncated = (total: number): string => t('json.truncated', { total })
  const showBubble = text !== '' || rest.length > 0
  const collapsible = foldable(text)
  // The newest user message reads unfolded until the next one arrives.
  const expanded = chosen ?? data.seq >= newestUserSeq
  const clamped = collapsible && !expanded
  const toggle = (next: boolean): void => {
    setChosen(next)
    foldChoices.write(foldScope, data.seq, next)
  }

  const saveEdit = (newText: string, selection: ModelSelection | null): void => {
    setBusy(true)
    setFailed(null)
    const submit = async (): Promise<void> => {
      const changed = selection !== null && (
        currentModel === null
        || currentModel.provider !== selection.provider
        || currentModel.model !== selection.model
        || currentModel.reasoningEffort !== selection.reasoningEffort
      )
      if (changed && !await selectModel(selection)) throw new Error('message-tools: model selection rejected')
      await editMessage(data.seq, newText)
    }
    void submit()
      .then(() => { setEditing(false) })
      .catch(() => { setFailed('edit') })
      .finally(() => { setBusy(false) })
  }
  const confirmWithdraw = (): void => {
    setBusy(true)
    setFailed(null)
    // A landed withdrawal auto-backfills the target's original text into the
    // composer draft (never sends); a failed one backfills nothing.
    void withdrawAndBackfill({ withdraw: () => withdrawMessage(data.seq), backfill: backfillDraft }, text)
      .catch(() => { setFailed('withdraw') })
      .finally(() => {
        setBusy(false)
        setConfirming(false)
        setAcknowledged(false)
      })
  }

  if (editing) {
    return (
      <div className={css.userRow}>
        <div className={`${css.userStack} ${css.userStackEditing}`}>
          <InlineEditor
            initial={text}
            busy={busy}
            t={t}
            onSave={saveEdit}
            onCancel={() => { setEditing(false) }}
            targetSeq={data.seq}
            loadEditModel={loadEditModel}
            models={modelsAvailable
              ? { useModelDirectory, loadModels, t }
              : undefined}
          />
          {failed === 'edit' && <div className={css.actionError} role="status">{t('error.edit')}</div>}
        </div>
      </div>
    )
  }

  return (
    <div className={css.userRow} data-time-hover-root>
      <div className={css.userStack}>
        {node.kind === 'message-tools-edited' && (
          <div className={css.editedLabel}>{t('edited.badge')}</div>
        )}
        {node.kind === 'message-tools-restored' && (
          <div className={css.editedLabel}>{t('withdrawn.restored')}</div>
        )}
        {attachments.length > 0 && (
          <div className={css.attachmentRow} data-message-attachments>
            {attachments.map((attachment, index) => attachment.type === 'image'
              ? (
                <Fragment key={`image:${index}`}>
                  {renderImageGallery(renderMessageImages, renderFactorySlot, loadImage, {
                    images: [attachment.image], align: 'end', compact: attachments.length > 1,
                  })}
                </Fragment>
              )
              : (
                <span key={`file:${index}`} className={css.fileCard} title={attachment.file.name}>
                  <FileTypeIcon path={attachment.file.name} className={css.fileIcon} />
                  <span className={css.fileContent}>
                    <span className={css.fileName}>{attachment.file.name}</span>
                    <span className={css.fileMeta}>
                      {[fileExtension(attachment.file.name).toUpperCase().slice(0, 8), fileSizeText(attachment.file.bytes)]
                        .filter(Boolean).join(' ')}
                    </span>
                  </span>
                </span>
              ))}
          </div>
        )}
        {showBubble && (
          <div className={clamped ? `${css.bubble} ${css.clamped}` : css.bubble}>
            {userTextAvailable()
              // The official pipeline, with the facts the host's own user
              // bubble passes (the node's confirmed session labels and the
              // skills its step loaded): every registered user-text rule —
              // quote cards included — renders here as it would unshadowed.
              ? renderFactorySlot('conversation.user.text', { text, facts: userTextFacts(data), interactive: true })
              : projectUserText(text)}
            {rest.map((block, index) => (
              <JsonBlock key={index} label={t('message.extraBlock')} payload={block} truncatedLabel={truncated} />
            ))}
            {clamped && <div className={css.fade} aria-hidden onClick={() => { toggle(true) }} />}
            {collapsible && (
              <div className={css.foldBar}>
                <Tooltip label={expanded ? t('fold.collapse') : t('fold.expand')} side="bottom">
                  <button
                    type="button"
                    className={css.foldToggle}
                    aria-label={expanded ? t('fold.collapse') : t('fold.expand')}
                    aria-expanded={expanded}
                    onClick={() => { toggle(!expanded) }}
                  >
                    <IconChevronDownOutlineMedium />
                  </button>
                </Tooltip>
              </div>
            )}
          </div>
        )}
      </div>
      <div className={css.actions}>
        <CopyButton text={text} t={t} />
        <Tooltip label={t('edit')} side="bottom">
          <button
            type="button"
            className={css.action}
            aria-label={t('edit')}
            onClick={() => { setFailed(null); setEditing(true) }}
          >
            <IconEditOutlineMedium />
          </button>
        </Tooltip>
        <Tooltip label={t('action.withdraw')} side="bottom">
          <button
            type="button"
            className={css.action}
            aria-label={t('action.withdraw')}
            onClick={() => { setFailed(null); setAcknowledged(false); setConfirming(true) }}
          >
            <IconUndoOutlineMedium />
          </button>
        </Tooltip>
      </div>
      {failed === 'withdraw' && <div className={css.actionError} role="status">{t('error.withdraw')}</div>}
      {confirming && (
        <RiskConfirmation
          open
          title={t('withdraw.title')}
          description={t('withdraw.description')}
          acknowledgeLabel={t('withdraw.acknowledge')}
          cancelLabel={t('cancel')}
          closeLabel={t('close')}
          confirmLabel={t('withdraw.confirm')}
          acknowledged={acknowledged}
          disabled={busy}
          onAcknowledgedChange={setAcknowledged}
          onCancel={() => { setConfirming(false); setAcknowledged(false) }}
          onConfirm={confirmWithdraw}
        />
      )}
    </div>
  )
})
