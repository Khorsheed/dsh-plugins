/**
 * The card-detail reader: the body of one non-board strip row. It is TOLD which
 * card to show — `canvasId` and `cardId` arrive as props from the active row —
 * and subscribes to the shared store only for its rev, so a board mutation
 * anywhere makes it re-read. Kind + status + source + times in the header, the
 * FULL text through `MarkdownText` (the board shows only the summary), the
 * comment thread (readable and postable), the ghost proposal's ✓/✗, and the
 * attachment area (url → link; file → the official document preview via
 * `ctx.sidebarRight.openResource`).
 *
 * This is the board family's only editor: a card's edit toggle and the
 * new-card draft (the surface holds the draft's text and passes it in
 * `create`) both land on the same pad invariants (CardTextarea: uncontrolled,
 * IME composition as a hard stop, ⌘⏎ saves, and this root stays the one scroll
 * container). The paste arm lives here too — the one place the clipboard is
 * read, so a pasted page, table, image, or markup is decided against the card
 * text it would produce (§11.6 item 3). A pasted image's bytes go to the host's
 * attachment store and only its pointer enters the text (§10.3); the row's
 * `pathImages` and `images` resolve that pointer back for both renderers.
 * A card has exactly one content kind: markdown (with text images) or a shared
 * handwriting document. 阅读 shows that content, 编辑 uses its matching editor,
 * and 源码 is either raw markdown or structured handwriting JSON. An HTML card
 * keeps render / source / split without a mixed drawing region.
 *
 * @module @khorsheed/dsh-canvas/client
 */
import {
  useCallback, useEffect, useMemo, useRef, useState,
  type ClipboardEvent as ReactClipboardEvent, type ReactNode,
} from 'react'
import { Toast, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives'
import { IconArchiveOutlineMedium, IconCheckOutlineMedium, IconCloseOutlineMedium, IconListPenOutlineMedium, IconRefreshOutlineMedium, IconRightUpOutlineMedium, IconSparkleMedium, IconTrashOutlineMedium } from '../icons.tsx'
import { MoreMenu } from '../more-menu.tsx'
import { ConfirmDelete } from '../confirm-delete.tsx'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { attachBridge } from '@khorsheed/dsh-inline-html-render/src/client/bridge.ts'
import { buildCardSrcDoc } from '@khorsheed/dsh-inline-html-render/src/client/srcdoc.ts'
import { cardNameOf, cardTitleOf, detectCardFormat, htmlTitleOf, plainInline } from '../../card-format.ts'
import { withoutDrawLines } from '../../text-blocks.ts'
import { imageHtmlOf, imageMarkdownOf } from '../../image-token.ts'
import { CardMarkdown } from './CardMarkdown.tsx'
import {
  documentHeadingOf,
  type BoardCard, type BoardManuscript, type BoardMutationResult, type CanvasBoard,
  type CanvasError, type CanvasImageError, type CardContent,
} from '../../types.ts'
import { CardContentEditor, contentOf, contentSource, HandwritingPreview, parseContentSource } from '../content.tsx'
import type { CanvasDetailProps } from '../contract.ts'
import { categoryLabelMap } from '../category-label.ts'
import { KindTag } from './DetailCrumbs.tsx'
import { DetailHeader, DetailModeSeg } from './DetailHeader.tsx'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import { canvasErrorText } from '../error-text.ts'
import { base64Of, imageFilesOf, type CanvasImageFile } from '../images.ts'
import { choosePaste, type PasteArm } from '../paste-table.ts'
import type { CanvasKey } from '../locales.ts'
import { CardTextarea } from '../space/CardTextarea.tsx'
import { agoOf, basenameOf, messageOf } from '../text.ts'
import { FollowUp } from '../follow-up.tsx'
import { cardQuoteOf, commentQuoteOf } from '../quote.ts'
import { useImageLightbox } from './image-lightbox.tsx'
import { typedTitleOf } from '../../card-types.ts'
import { FieldForm, FieldList, type RefCandidate } from '../type/fields.tsx'
import { cardDeleteNoteOf, cardSectionsOf, manuscriptsOwned, useGenreSeats } from '../genre-seats.tsx'
import css from './CanvasDetailView.module.css'

function selectSessionDirectory(state: SessionListState, sessionId: SessionId): string | undefined {
  const row = state.byId[sessionId]
  const projected = state.projectionsBySession[sessionId]?.values?.workingDirectory ?? row?.projectionValues?.workingDirectory
  return typeof projected === 'string' ? projected : row?.cwd
}

/** What each paste arm reports about itself (the toast's whole copy). */
const PASTE_VERDICT: Record<Exclude<PasteArm, 'plain'>, CanvasKey> = {
  page: 'paste.page',
  table: 'paste.table',
  formatted: 'paste.formatted',
  words: 'paste.words',
  markup: 'paste.markup',
}

/** What each image failure says (§10.3's four codes; `unreadable` rides the store's news). */
const IMAGE_FAILURE: Record<CanvasImageError, CanvasKey> = {
  unavailable: 'paste.imageUnavailable',
  'not-image': 'paste.imageType',
  'too-large': 'paste.imageSize',
  unreadable: 'paste.imageUnavailable',
}

/** Every way the detail shows a card's body. */
type Mode = 'read' | 'edit' | 'source' | 'render' | 'split'

/** A markdown card is a flow of blocks: read it, edit it, or open its markdown. */
const FLOW_MODES: readonly Mode[] = ['read', 'edit', 'source']

/** An HTML card is one page: render it, read its source, or both side by side (§11.6 item 1). */
const PAGE_MODES: readonly Mode[] = ['render', 'source', 'split']

/** Each mode's button words. */
const MODE_LABEL: Record<Mode, CanvasKey> = {
  read: 'detail.read',
  edit: 'detail.edit',
  source: 'detail.source',
  render: 'detail.render',
  split: 'detail.split',
}

/** A mode as the card's format has it: the two families never mix. */
function modeFor(mode: Mode, html: boolean): Mode {
  if (html) return mode === 'read' || mode === 'edit' ? 'render' : mode
  return mode === 'render' || mode === 'split' ? 'read' : mode
}

/** The mode switch: one segmented control, whichever family the card reads in. */
function ModeSeg({ modes, mode, onMode, t }: {
  readonly modes: readonly Mode[]
  readonly mode: Mode
  readonly onMode: (mode: Mode) => void
  readonly t: CanvasDetailProps['t']
}): ReactNode {
  return (
    <DetailModeSeg
      modes={modes.map(candidate => ({ id: candidate, label: t(MODE_LABEL[candidate]) }))}
      mode={mode}
      onMode={onMode}
      label={t('detail.viewMode')}
    />
  )
}

/**
 * A markdown card read as its flow: each run of words through the shared
 * renderer (images inline, as markdown draws them), each drawing where the
 * text places it — or after the words, when the text does not. A picture
 * opens large on a click.
 */
export function CardFlow({ t, content, labels, pathImages }: {
  readonly t: CanvasDetailProps['t']
  readonly content: CardContent
  readonly labels: MarkdownLabels
  readonly pathImages: CanvasDetailProps['pathImages']
}): ReactNode {
  if (content.kind === 'handwriting') return <HandwritingPreview document={content.document} />
  const text = withoutDrawLines(content.text)
  if (text.trim().length === 0) return <div className={css.notice}>{t('detail.nothingToRender')}</div>
  const { onClick, lightbox } = useImageLightbox(t)
  return (
    <div className={css.flow} onClick={onClick}>
      {lightbox}
      <CardMarkdown text={text} labels={labels} pathImages={pathImages} />
    </div>
  )
}

/** Fallback for a minimal composition without ui-session. */
const useNoSessions = ((selector: (snapshot: { byId: Record<string, never> }) => unknown) =>
  selector({ byId: {} })) as unknown as CanvasDetailProps['useSessions']

/**
 * The sandboxed HTML frame (the strict card CSP, no network, the capability
 * bridge for link/copy/height). Both helpers come from inline-html-render's
 * SOURCE plane — bundled into this client, zero runtime coupling.
 */
function HtmlFrame({ html }: { html: string }): ReactNode {
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  useEffect(() => {
    const frame = frameRef.current
    if (frame === null) return
    return attachBridge(frame)
  }, [])
  return (
    <iframe
      ref={frameRef}
      className={css.htmlFrame}
      sandbox="allow-scripts"
      srcDoc={buildCardSrcDoc(html)}
      title="HTML"
    />
  )
}

/** The card-detail reader. */
export function CanvasDetailView(props: CanvasDetailProps): ReactNode {
  const {
    t, sessionId, canvasId, cardId, create, crumbs, readBoard, patchCard, addComment, deleteCard, openFile, useSelection,
    talkAvailable, quoteToConversation, attachImage, images, pathImages, writeManuscript, openManuscript,
  } = props
  // Only the rev is read from the shared store: which card this page shows came
  // in as a prop the moment the detail became its own tab (stage ⑧).
  const boardRev = useSelection(current => current.rev)
  const seats = useGenreSeats()
  const useSessions = props.useSessions ?? useNoSessions
  const workspaceRoot = useSessions(sessions =>
    sessionId === undefined ? undefined : selectSessionDirectory(sessions, sessionId))
  /** The pane (root scope) can sit above no session: the reader then reads only. */
  const noSession = sessionId === undefined

  const [open, setOpen] = useState<{ board: CanvasBoard; version: string } | null>(null)
  /** An archived canvas reads only, like a session-less seat (its board says so too). */
  const readonly = !!props.sharedText || noSession || (open !== null && open.board.archivedAt !== null)
  const [loadError, setLoadError] = useState<string | null>(null)
  /** How the body shows; `modeFor` maps it onto the card's format. */
  const [memberDraft, setMemberDraft] = useState<{ original: string; text: string } | null>(null)
  const [mode, setMode] = useState<Mode>('read')
  const [contentDraft, setContentDraft] = useState<CardContent | null>(null)
  const [toast, setToast] = useState<{ text: string; seq: number; undo?: () => void } | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  /** The typed card's field form is open (card types, P1a). */
  const [editingFields, setEditingFields] = useState(false)
  const [fillFocus, setFillFocus] = useState<string | undefined>(undefined)
  /** The chat seam's probe: null while probing, so entries never flash. */
  const toastSeqRef = useRef(0)

  // The host's Toast owns its timer and reports back (v2.2: the hand-rolled
  // banner div and its timeout constant are gone — same job, host's tokens).
  const showToast = useCallback((text: string, undo?: () => void) => {
    toastSeqRef.current += 1
    setToast({ text, seq: toastSeqRef.current, ...(undo === undefined ? {} : { undo }) })
  }, [])

  /** Localized copy for one shared error code. */
  const errorText = useCallback((error: CanvasError): string => canvasErrorText(t, error), [t])

  /** Unwrap the transport envelope, reporting a failure instead of throwing. */
  const run = useCallback(async <T,>(call: () => Promise<RemoteResult<T>>): Promise<T | null> => {
    try {
      const result = await call()
      if (result.ok) return result.value
      setFatal(result.error.message)
      return null
    } catch (error) {
      setFatal(messageOf(error))
      return null
    }
  }, [])

  /* ------------------------------------------------------------ following */

  // Read this tab's canvas: on a new one, and again whenever any tab mutates a
  // board (the store's rev is the freshness channel).
  useEffect(() => {
    if (canvasId === null) {
      setOpen(null)
      setLoadError(null)
      return
    }
    let cancelled = false
    void (async () => {
      const value = await run(() => readBoard({ canvasId }))
      if (cancelled || value === null) return
      if (!value.ok) {
        setOpen(null)
        setLoadError(errorText(value.error))
        return
      }
      setLoadError(null)
      // The tab's poll bumps the rev with nothing new most of the time: an
      // unchanged version keeps the board object, so nothing re-renders.
      setOpen(current => current !== null && current.board.id === value.board.id && current.version === value.version
        ? current
        : { board: value.board, version: value.version })
    })()
    return () => { cancelled = true }
  }, [canvasId, boardRev, readBoard, run, errorText])

  // Turning to another card returns the body to the reading state.
  useEffect(() => {
    setMode('read')
  }, [canvasId, cardId])

  // A draft opens where the work is: an empty reading pane is not a writing
  // surface, and the ＋新卡 gesture's whole point is the keyboard.
  const drafting = create !== undefined
  useEffect(() => { if (drafting) setMode('edit') }, [drafting])

  /** Run one mutation: the service answers the fresh board; apply it in place. */
  const mutate = useCallback(async (
    call: (sessionId: SessionId) => Promise<RemoteResult<BoardMutationResult>>,
    toastKey?: Parameters<typeof t>[0],
    undo?: () => void,
  ): Promise<void> => {
    if (sessionId === undefined) return
    const value = await run(() => call(sessionId))
    if (value === null) return
    if (!value.ok) {
      showToast(errorText(value.error))
      return
    }
    setOpen({ board: value.board, version: value.version })
    // Some writes announce themselves by being visible — a stroke lands on the
    // pad the moment it saves, so a toast per stroke would only be noise.
    if (toastKey !== undefined) showToast(t(toastKey), undo)
  }, [sessionId, run, showToast, errorText, t])

  // 与 Agent 对谈 / 开始写作 / 追问 quote into the session's own input; they
  // hide where the composition has none (and a session-less pane has none).
  const canTalk = !noSession && talkAvailable(sessionId)

  const quote = useCallback((block: string) => {
    if (sessionId === undefined) return
    showToast(quoteToConversation(sessionId, block) ? t('talk.quoted') : t('talk.unavailable'))
  }, [sessionId, quoteToConversation, showToast, t])

  /**
   * The image arm of a paste (§10.3): the clipboard's files go to the host's
   * attachment store and the card keeps the pointer, spelled for whichever
   * renderer the card it would produce uses — an `<img>` inside a page,
   * markdown everywhere else. Pixels never enter card text.
   */
  const uploadImages = useCallback(async (
    files: readonly CanvasImageFile[], page: boolean,
  ): Promise<string[]> => {
    const lines: string[] = []
    let failure: CanvasImageError | undefined
    for (const { file, mediaType } of files) {
      const data = await base64Of(file)
      const outcome = await run(() => attachImage({ data, mediaType, name: file.name }))
      if (outcome === null) return []
      if (!outcome.ok) {
        failure = outcome.error
        continue
      }
      lines.push(page ? imageHtmlOf(outcome.ref, file.name) : imageMarkdownOf(outcome.ref, file.name))
    }
    // A refused file is the news that matters; a partial success still says
    // what landed. With nothing inserted there is nothing to report.
    if (failure !== undefined) showToast(t(IMAGE_FAILURE[failure]))
    else if (lines.length > 0) showToast(t('paste.image'))
    return lines
  }, [attachImage, run, showToast, t])

  /** The image arm inside one raw textarea: upload, then insert where the paste was. */
  const pasteImages = useCallback(async (
    files: readonly CanvasImageFile[], element: HTMLTextAreaElement, from: number, to: number,
  ): Promise<void> => {
    // The form is decided against the card WITHOUT the pasted run, exactly as
    // `choosePaste` decides markup: clearing the selection first is what makes
    // "replace the whole page with one image" a markdown card, correctly.
    const page = detectCardFormat(`${element.value.slice(0, from)}${element.value.slice(to)}`) === 'html'
    const lines = await uploadImages(files, page)
    if (lines.length === 0) return
    // The caret may have moved while the bytes were in flight: the insertion
    // goes where the paste was, which is what the user aimed at.
    element.setRangeText(lines.join('\n'), from, to, 'end')
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }, [uploadImages])

  /**
   * The paste arm (§11.6 item 3, §11.2 row 12): markup may only land when the
   * card it would produce still reads as one page, because THAT is what the
   * renderer sniffs. The decision is `choosePaste`'s — this is the one place
   * the clipboard is read, and the one place a pasted table turns markdown.
   */
  const onPaste = useCallback((event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const clipboard = event.clipboardData
    if (clipboard === null) return
    const element = event.currentTarget
    const from = element.selectionStart ?? element.value.length
    const to = element.selectionEnd ?? from
    const files = imageFilesOf(clipboard.files)
    if (files.length > 0) {
      // Taken over BEFORE the first await: after one, the browser has already
      // run its own (empty) text insertion.
      event.preventDefault()
      void pasteImages(files, element, from, to)
      return
    }
    const markup = clipboard.getData('text/html')
    if (markup.trim().length === 0) return
    const words = clipboard.getData('text/plain')
    const choice = choosePaste(markup, words, candidate =>
      `${element.value.slice(0, from)}${candidate}${element.value.slice(to)}`)
    if (choice.arm !== 'plain') showToast(t(PASTE_VERDICT[choice.arm]))
    // When the clipboard's text flavor is what lands, the browser does the
    // inserting: its own undo entry, nothing to take over.
    if (choice.arm === 'plain' || choice.arm === 'words') return
    event.preventDefault()
    element.setRangeText(choice.text, from, to, 'end')
    // The textarea is uncontrolled, so only an input event moves the owner's
    // copy of its text (the draft's dirty flag rides that report).
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }, [pasteImages, showToast, t])

  /* -------------------------------------------------------------- rendering */

  /** Localized chrome the shared markdown renderer needs (code-block copy, footnotes). */
  const markdownLabels = useMemo<MarkdownLabels>(() => ({
    code: {
      copyLabel: t('markdown.copy'),
      copiedLabel: t('markdown.copied'),
    },
    footnotes: t('markdown.footnotes'),
  }), [t])

  const card: BoardCard | null = open?.board.cards.find(candidate => candidate.id === cardId) ?? null

  // The category words come from the board's own catalog (stage ⑤): the map
  // carries the built-ins' dictionary names and whatever the user renamed.
  const categoryLabels = useMemo(
    () => categoryLabelMap(open?.board.categories ?? [], t),
    [open?.board.categories, t],
  )

  // A typed card's names come from its fields: the title field when filled,
  // the text's own name otherwise. Refs read other cards the same way.
  const nameOf = useCallback((id: string): string | undefined => {
    const row = open?.board.cards.find(candidate => candidate.id === id)
    if (row === undefined) return undefined
    const definition = open?.board.categories.find(category => category.id === row.kind)?.definition
    return typedTitleOf(definition, row.fields) || cardNameOf(row) || row.id
  }, [open])
  const refCandidates = useMemo<readonly RefCandidate[]>(
    () => (open?.board.cards ?? [])
      .filter(row => row.status !== 'archived')
      .map(row => {
        const role = open?.board.categories.find(category => category.id === row.kind)?.role
        return { id: row.id, name: nameOf(row.id) ?? row.id, kind: row.kind, ...(role === undefined ? {} : { role }) }
      }),
    [open, nameOf],
  )

  /* ------------------------------------------------------------ create mode */

  // The detail page is the ONLY card editor (v2.2 ②), so ＋新卡 opens THIS
  // page with the owner's draft instead of the board's in-place textarea: no
  // card to read, nothing on disk until the first save, and the tab owns the
  // one exit gesture (its back bar asks once before dropping a draft — §11.6
  // item 5). The blur commit is off here: a click elsewhere must never
  // create a card.

  // The host's Toast owns its timer; every face of the page shows the same one.
  const toastNode = toast !== null && (
    <Toast
      key={toast.seq}
      text={toast.text}
      {...(toast.undo === undefined ? {} : {
        holdMs: 6000,
        actions: [{
          label: t('toast.undo'),
          onClick: () => { const undo = toast.undo; setToast(null); undo?.() },
        }],
      })}
      onDone={() => { setToast(null) }}
    />
  )

  if (create !== undefined) {
    const draftMode = modeFor(mode, false)
    return (
      <div className={css.root}>
        <DetailHeader t={t} crumbs={crumbs} here={t('crumb.newCard')} cardId={null}>
          <KindTag
            t={t}
            kind={create.kind}
            categories={open?.board.categories ?? []}
            labels={categoryLabels}
            // Re-filing a draft is the ＋新卡 menu's own verb: one draft per
            // canvas, re-categorized in place.
            onPick={create.onKind}
          />
          <span className={`${css.ghostFlag} ${css.rowFlag}`}>{t('detail.unsaved')}</span>
          <span className={css.spacer} />
          <ModeSeg modes={FLOW_MODES} mode={draftMode} onMode={setMode} t={t} />
        </DetailHeader>
        <div className={css.body} data-mode={draftMode === 'edit' ? 'edit' : undefined}>
          {draftMode === 'edit' ? (
            <CardContentEditor
              t={t}
              content={create.content}
              placeholder={t('board.newCardPlaceholder')}
              autoFocus
              hint={t(contentSource(create.content).includes('\n') ? 'detail.createHintMulti' : 'detail.createHint')}
              submitOn="auto-enter"
              onPaste={onPaste}
              onChange={create.onContentChange}
              onSave={content => { void create.onSave(create.kind, content) }}
              onCancel={create.onLeave}
            />
          ) : draftMode === 'source' ? (
            <div className={css.sourcePane}>
              <CardTextarea
                className={css.editor}
                defaultValue={contentSource(create.content)}
                placeholder={t('board.newCardPlaceholder')}
                submitOn={create.content.kind === 'text' ? 'auto-enter' : 'mod-enter'}
                blurSubmits={false}
                autoFocus
                {...(create.content.kind === 'text' ? { onPaste } : {})}
                onTextChange={source => {
                  const next = parseContentSource(create.content.kind, source)
                  if (next !== undefined) create.onContentChange(next)
                }}
                onSubmit={source => {
                  const next = parseContentSource(create.content.kind, source)
                  if (next !== undefined) void create.onSave(create.kind, next)
                }}
                onCancel={create.onLeave}
              />
              <span className={css.editHint}>
                {t(contentSource(create.content).includes('\n') ? 'detail.createHintMulti' : 'detail.createHint')}
              </span>
            </div>
          ) : (
            <div className={css.renderPane}>
              {create.content.kind === 'handwriting' ? (
                <HandwritingPreview document={create.content.document} />
              ) : detectCardFormat(create.content.text) === 'html' ? (
                <HtmlFrame html={images.cardHtml(create.content.text)} />
              ) : (
                <CardFlow t={t} content={create.content} labels={markdownLabels} pathImages={pathImages} />
              )}
            </div>
          )}
        </div>
        {toastNode}
        {fatal !== null && (
          <div className={css.fatal} onClick={() => { setFatal(null) }}>{fatal}</div>
        )}
      </div>
    )
  }

  // Every stand-in page keeps the crumb row, so the way back never depends on
  // the card having loaded.
  const notice = (text: string): ReactNode => (
    <div className={css.root}>
      {crumbs !== undefined && <DetailHeader t={t} crumbs={crumbs} here={crumbs.heading} cardId={cardId} />}
      <div className={css.notice}>{text}</div>
    </div>
  )
  if (canvasId === null) return notice(t('detail.empty'))
  if (loadError !== null) return notice(loadError)
  if (open === null) return notice(t('state.loading'))
  if (card === null) return notice(t('detail.cardGone'))

  const proposed = card.status === 'proposed'
  const archived = card.status === 'archived'
  /** The card's type, when its category has an adopted one: the fields show above the body. */
  const definition = open.board.categories.find(category => category.id === card.kind)?.definition
  const format = detectCardFormat(card.text)
  // An html document's heading is its <title>, never the doctype opener.
  const heading = card.kind === 'document'
    ? (format === 'html' ? (htmlTitleOf(card.text) !== undefined ? { title: htmlTitleOf(card.text)!, body: '' } : undefined) : documentHeadingOf(card.text))
    : undefined
  const created = Date.parse(card.createdAt)
  // HTML renders as one page; markdown keeps text images, and handwriting is a separate content kind.
  const html = detectCardFormat(card.text) === 'html'
  const view = modeFor(mode, html)
  const content = contentOf(card)
  const updated = Date.parse(card.updatedAt)
  // The page you read a card on is where you decide it is done, so its fate
  // lives here too: archive (undoable) for a kept card, and a true delete
  // behind a confirmation for any settled one. It ends the crumb row.
  // Turning the same card twice would only fork the piece: once it has a
  // manuscript, the entry opens the newest one instead.
  const turned = open.board.manuscripts
    .filter(row => row.fromCardId === card.id)
    .reduce<BoardManuscript | undefined>((newest, row) => newest === undefined || row.updatedAt > newest.updatedAt ? row : newest, undefined)
  /** Archive the card, with the undo the toast carries. */
  const archiveCard = (): void => {
    void mutate(sid => patchCard(sid, {
      canvasId: open.board.id, cardId: card.id, status: 'archived',
    }), 'toast.cardArchived', () => void mutate(sid => patchCard(sid, {
      canvasId: open.board.id, cardId: card.id, status: 'kept',
    }), 'toast.cardRestored'))
  }
  const turnIntoManuscript = async (): Promise<void> => {
    if (turned !== undefined) {
      openManuscript(open.board.id, turned.id, turned.title)
      return
    }
    if (sessionId === undefined) return
    // A document's heading is its name; the markdown `#` is not part of it.
    const title = (heading === undefined ? '' : plainInline(heading.title)) || cardTitleOf(card.text) || card.id
    const value = await run(() => writeManuscript(sessionId, {
      canvasId: open.board.id, title, body: withoutDrawLines(card.text), fromCardId: card.id, sources: { used: [card.id] },
    }))
    if (value === null) return
    if (!value.ok) {
      showToast(errorText(value.error))
      return
    }
    showToast(t('ms.turned'))
    openManuscript(open.board.id, value.manuscript.id, value.manuscript.title)
  }
  const moreMenu = !proposed && !readonly ? (
    <MoreMenu
      label={t('action.more')}
      className={css.tool}
      items={[
        // Quoting a passage is the quote plugin's selection menu; the whole
        // card goes from here, so the header keeps only the view switch
        // (2026-09-28 review).
        ...(canTalk && !archived ? [{
          id: 'quote',
          label: t('card.quoteWhole'),
          icon: <IconRightUpOutlineMedium size={14} />,
        }] : []),
        // A document card that became the piece is turned into a manuscript
        // by hand (the 2026-09-27 decision): the card stays as material, the
        // manuscript starts from its text and names it as its first source.
        // An HTML page is not markdown, so it cannot be turned.
        // A genre that owns the 成稿 keeps its text in its own surfaces.
        ...(card.kind === 'document' && !manuscriptsOwned(seats, open.board) ? [{
          id: 'manuscript',
          label: t(turned !== undefined ? 'ms.openTurned' : format === 'html' ? 'ms.toManuscriptHtml' : 'ms.toManuscript'),
          icon: <IconListPenOutlineMedium size={14} />,
          disabled: turned === undefined && format === 'html',
        }] : []),
        ...(archived ? [] : [{ id: 'archive', label: t('card.archive'), icon: <IconArchiveOutlineMedium size={14} /> }]),
        { id: 'delete', label: t('action.delete'), icon: <IconTrashOutlineMedium size={14} />, danger: true },
      ]}
      onSelect={id => {
        if (id === 'delete') { setAskDelete(true); return }
        if (id === 'quote') {
          quote(cardQuoteOf(t, card, {
            canvasTitle: open.board.title, kindLabel: categoryLabels.get(card.kind) ?? card.kind,
          }))
          return
        }
        if (id === 'manuscript') { void turnIntoManuscript(); return }
        archiveCard()
      }}
    />
  ) : null

  return (
    <div className={css.root}>
      <DetailHeader
        t={t}
        crumbs={crumbs}
        here={nameOf(card.id) || crumbs?.heading || card.id}
        cardId={card.id}
        trailing={crumbs === undefined ? undefined : moreMenu}
        // Only an HTML page gets a title line: a markdown card's heading is
        // already the body's first line, and the crumb names the card.
        title={html && heading !== undefined ? <div className={css.title}>{plainInline(heading.title)}</div> : undefined}
      >
        <KindTag
          t={t}
          kind={card.kind}
          categories={open.board.categories}
          labels={categoryLabels}
          suffix={card.createdBy === 'agent' && !proposed ? t('card.fromAgent') : undefined}
          onPick={readonly || archived ? undefined : kind => void mutate(sid => patchCard(sid, {
            canvasId: open.board.id, cardId: card.id, kind,
          }), 'toast.cardSaved')}
        />
        {proposed && (
          <span className={css.ghostFlag}>
            <IconSparkleMedium size={12} />
            {t('card.proposed')}
          </span>
        )}
        {archived && (
          <span className={css.archivedTag}>
            <IconArchiveOutlineMedium size={11} />
            {t('detail.archived')}
          </span>
        )}
        {html && <span className={css.formatTag}>{t('detail.formatHtml')}</span>}
        {card.kind === 'question' && card.question !== undefined && (
          <span className={css.qState} data-state={card.question.state}>
            <span className={css.qDot} />
            {card.question.state === 'open'
              ? t('q.open')
              : card.question.state === 'exploring'
                ? t('q.exploring')
                : t('q.answered')}
          </span>
        )}
        {!Number.isNaN(created) && <span>{t('detail.created', { time: agoOf(created, t) })}</span>}
        {!Number.isNaN(updated) && updated !== created && (
          <span>{t('detail.updated', { time: agoOf(updated, t) })}</span>
        )}
        {card.source !== undefined && (card.source.type === 'url' ? (
          <a className={css.source} href={card.source.ref} target="_blank" rel="noreferrer" title={card.source.ref}>
            <span>{t('detail.origin', { name: card.source.title ?? card.source.ref })}</span>
            <IconRightUpOutlineMedium size={10} />
          </a>
        ) : card.source.type === 'file' ? (
          <button
            type="button"
            className={css.source}
            title={card.source.ref}
            onClick={() => { if (sessionId !== undefined) openFile(sessionId, workspaceRoot, card.source!.ref) }}
          >
            <span>{t('detail.origin', { name: card.source.title ?? basenameOf(card.source.ref) })}</span>
            <IconRightUpOutlineMedium size={10} />
          </button>
        ) : (
          <span className={css.sourceText}>{t('detail.origin', { name: card.source.title ?? card.source.ref })}</span>
        ))}
        <span className={css.spacer} />
        {props.sharedText?.canEdit && (
          <ModeSeg modes={['read', 'edit']} mode={memberDraft ? 'edit' : 'read'} t={t}
            onMode={next => setMemberDraft(next === 'edit' ? { original: card.text, text: card.text } : null)} />
        )}
        {!proposed && !archived && !readonly && (
          <ModeSeg modes={html ? PAGE_MODES : FLOW_MODES} mode={view} onMode={setMode} t={t} />
        )}
        {archived && !readonly && (
          <button
            type="button"
            className={css.iconButton}
            onClick={() => void mutate(sid => patchCard(sid, {
              canvasId: open.board.id, cardId: card.id, status: 'kept',
            }), 'toast.cardRestored')}
          >
            <IconRefreshOutlineMedium size={12} />
            {t('card.restore')}
          </button>
        )}
        {/* A composition without the crumb row keeps the ⋯ where it was. */}
        {crumbs === undefined && moreMenu}
      </DetailHeader>

      {proposed && !readonly && (
        <div className={css.ghostActions}>
          <button
            type="button"
            className={css.accept}
            onClick={() => void mutate(sid => patchCard(sid, {
              canvasId: open.board.id, cardId: card.id, status: 'kept',
            }), 'toast.accepted')}
          >
            <IconCheckOutlineMedium size={12} />
            {t('card.accept')}
          </button>
          <button
            type="button"
            onClick={() => void mutate(sid => patchCard(sid, {
              canvasId: open.board.id, cardId: card.id, status: 'archived',
            }), 'toast.rejected')}
          >
            <IconCloseOutlineMedium size={12} />
            {t('card.reject')}
          </button>
        </div>
      )}

      {definition !== undefined && (
        <div className={css.fields}>
          {editingFields ? (
            <FieldForm
              key={card.id}
              t={t}
              definition={definition}
              values={card.fields}
              candidates={refCandidates}
              selfId={card.id}
              focus={fillFocus}
              onSave={fields => {
                setEditingFields(false)
                void mutate(sid => patchCard(sid, {
                  canvasId: open.board.id, cardId: card.id, fields,
                }), 'field.saved')
              }}
              onCancel={() => { setEditingFields(false) }}
            />
          ) : (
            <>
              <FieldList
                t={t}
                definition={definition}
                values={card.fields}
                nameOf={nameOf}
                onOpenRef={id => { crumbs?.onStep(id) }}
                titled={crumbs !== undefined}
                onFill={readonly || proposed || archived ? undefined : (key) => {
                  setFillFocus(key)
                  setEditingFields(true)
                }}
              />
              {!readonly && !proposed && !archived && (
                <button type="button" className={css.fieldsEdit} onClick={() => { setFillFocus(undefined); setEditingFields(true) }}>
                  <IconListPenOutlineMedium size={12} />
                  {t('field.edit')}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {props.sharedText?.canEdit && memberDraft ? (
        <MarkdownEditor text={memberDraft.text} submitOn="mod-enter" autoFocus blurSubmits={false}
          hint={t('card.editHint')} markdownLabels={markdownLabels}
          onTextChange={text => setMemberDraft({ ...memberDraft, text })}
          actions={{ cancelLabel: t('shared.cancel'), saveLabel: t('shared.save') }}
          onCancel={() => setMemberDraft(null)}
          onSave={async text => {
            try {
              if (await props.sharedText!.save({ canvasId: open.board.id, cardId: card.id, text, expectedText: memberDraft.original })) {
                setMemberDraft(null)
                showToast(t('toast.cardSaved'))
              } else showToast(t('shared.stale'))
            } catch { showToast(t('shared.stale')) }
          }} />
      ) : html ? (
        <div className={css.body} data-mode={view}>
          {view === 'source' || view === 'split' ? (
            <div className={css.sourcePane}>
              <CardTextarea
                className={css.editor}
                defaultValue={card.text}
                submitOn="mod-enter"
                autoFocus={view === 'source'}
                onPaste={onPaste}
                onSubmit={text => {
                  const trimmed = text.trim()
                  setMode('render')
                  if (trimmed.length === 0 || trimmed === card.text) return
                  void mutate(sid => patchCard(sid, {
                    canvasId: open.board.id, cardId: card.id, content: { kind: 'text', text: trimmed },
                  }), 'toast.cardSaved')
                }}
                onCancel={() => { setMode('render') }}
              />
              <span className={css.editHint}>{t('card.editHint')}</span>
            </div>
          ) : null}
          {view === 'render' || view === 'split' ? (
            <div className={css.renderPane}>
              <HtmlFrame key={card.id} html={props.sharedText ? card.text : images.cardHtml(card.text)} />
            </div>
          ) : null}
        </div>
      ) : view === 'edit' && !readonly && !proposed && !archived ? (
        <CardContentEditor
          key={card.id}
          t={t}
          content={contentDraft ?? content}
          placeholder={t('block.placeholder')}
          autoFocus
          hint={t('block.hint')}
          onPaste={onPaste}
          onChange={next => { setContentDraft(next) }}
          onSave={next => {
            setMode('read')
            setContentDraft(null)
            if (JSON.stringify(next) === JSON.stringify(content)) return
            void mutate(sid => patchCard(sid, {
              canvasId: open.board.id, cardId: card.id, content: next,
            }), 'toast.cardSaved')
          }}
          onCancel={() => { setMode('read'); setContentDraft(null) }}
        />
      ) : view === 'source' && !readonly && !proposed && !archived ? (
        content.kind === 'handwriting' ? (
          <div className={css.sourcePane}>
            <CardTextarea
              className={css.editor}
              defaultValue={contentSource(content)}
              submitOn="mod-enter"
              autoFocus
              onSubmit={source => {
                const next = parseContentSource('handwriting', source)
                if (next === undefined) return
                setMode('read')
                void mutate(sid => patchCard(sid, {
                  canvasId: open.board.id, cardId: card.id, content: next,
                }), 'toast.cardSaved')
              }}
              onCancel={() => { setMode('read') }}
            />
            <span className={css.editHint}>{t('card.editHint')}</span>
          </div>
        ) : (
          <MarkdownEditor
            text={card.text}
            submitOn="mod-enter"
            autoFocus
            hint={t('card.editHint')}
            markdownLabels={markdownLabels}
            pathImages={pathImages}
            onPaste={onPaste}
            onSave={text => {
              const trimmed = text.trim()
              setMode('read')
              if (trimmed.length === 0 || trimmed === card.text) return
              void mutate(sid => patchCard(sid, {
                canvasId: open.board.id, cardId: card.id, content: { kind: 'text', text: trimmed },
              }), 'toast.cardSaved')
            }}
            onCancel={() => { setMode('read') }}
          />
        )
      ) : definition !== undefined && card.text.trim() === '' && card.handwriting === undefined ? (
        // A typed card whose fields are its whole content: no empty body, and
        // no "write the text first" — the fields above are what it holds.
        null
      ) : (
        <div className={css.body} data-mode="read">
          <div className={css.renderPane}>
            <CardFlow t={t} content={content} labels={markdownLabels} pathImages={pathImages} />
          </div>
        </div>
      )}

      {/* A genre's sections of this card (none on a canvas without a genre). */}
      {cardSectionsOf(seats, open.board, card)}

      {!props.sharedText && <div className={css.thread}>
        <span className={css.threadTitle}>
          {card.comments.length === 0
            ? t('comment.write')
            : card.comments.length === 1
              ? t('comment.one')
              : t('comment.many', { count: String(card.comments.length) })}
        </span>
        {card.comments.map(comment => (
          <span key={comment.id} className={css.comment}>
            <span className={comment.author === 'agent' ? css.commentAuthor : undefined}>
              {comment.author === 'agent' ? t('comment.agent') : t('comment.user')}
            </span>
            {'：'}
            {comment.text}
            {comment.author === 'agent' && canTalk && (
              <>
                {' '}
                <FollowUp
                  t={t}
                  className={css.followUp}
                  onFollowUp={() => { quote(commentQuoteOf(t, comment.text, card, open.board.title)) }}
                />
              </>
            )}
          </span>
        ))}
        {!readonly && (
        <div className={css.commentForm}>
          <CardTextarea
            className={css.editor}
            // Remounted per comment count, so a sent comment clears the box.
            key={card.comments.length}
            placeholder={t('comment.placeholder')}
            submitOn="enter"
            onSubmit={text => {
              const trimmed = text.trim()
              if (trimmed.length === 0) return
              void mutate(sid => addComment(sid, {
                canvasId: open.board.id, cardId: card.id, text: trimmed,
              }), 'toast.commented')
            }}
          />
        </div>
        )}
      </div>}

      <ConfirmDelete
        t={t}
        ask={askDelete ? { kind: 'card', canvasId: open.board.id, cardId: card.id } : null}
        note={askDelete ? cardDeleteNoteOf(seats, open.board, card) : null}
        onArchive={archived || crumbs?.archiveFirst?.includes(card.id) !== true
          ? undefined
          : () => { setAskDelete(false); archiveCard() }}
        onCancel={() => { setAskDelete(false) }}
        onConfirm={() => {
          setAskDelete(false)
          // A success takes this card's row off the strip (the face's
          // `forget`), so the page unmounts onto the board it came from.
          void mutate(sid => deleteCard(sid, { canvasId: open.board.id, cardId: card.id }), 'toast.cardDeleted')
        }}
      />
      {toastNode}
      {fatal !== null && (
        <div className={css.fatal} onClick={() => { setFatal(null) }}>{fatal}</div>
      )}
    </div>
  )
}
