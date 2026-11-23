import type { ClipboardEvent as ReactClipboardEvent, ReactNode } from 'react'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { createHandwritingDocument, normalizeHandwritingDocument } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'
import { documentToSvg } from '@khorsheed/dsh-client-ui-handwriting/src/render.ts'
import { HandwritingEditor } from '@khorsheed/dsh-client-ui-handwriting/src/client/HandwritingEditor.tsx'
import { CardTextarea } from './space/CardTextarea.tsx'
import type { BoardCard, CardContent } from '../types.ts'
import css from './content.module.css'

export function contentOf(card: Pick<BoardCard, 'text' | 'handwriting'>): CardContent {
  return card.handwriting === undefined ? { kind: 'text', text: card.text } : { kind: 'handwriting', document: card.handwriting }
}

export function emptyContent(kind: CardContent['kind']): CardContent {
  return kind === 'handwriting'
    ? { kind: 'handwriting', document: createHandwritingDocument() as unknown as JsonValue }
    : { kind: 'text', text: '' }
}

export function hasContent(content: CardContent | undefined): boolean {
  if (content === undefined) return false
  if (content.kind === 'text') return content.text.trim().length > 0
  const document = normalizeHandwritingDocument(content.document)
  return document.strokes.length > 0 || document.images.length > 0
}

export function strokeCountOf(content: CardContent | undefined): number {
  return content?.kind === 'handwriting' ? normalizeHandwritingDocument(content.document).strokes.length : 0
}

export function contentSource(content: CardContent): string {
  return content.kind === 'text' ? content.text : JSON.stringify(content.document, null, 2)
}

export function parseContentSource(kind: CardContent['kind'], source: string): CardContent | undefined {
  if (kind === 'text') return { kind: 'text', text: source }
  try {
    const document = JSON.parse(source) as { version?: unknown }
    if (document.version !== 1) return undefined
    return { kind: 'handwriting', document: document as JsonValue }
  } catch {
    return undefined
  }
}

export function HandwritingPreview({ document }: { document: JsonValue }): ReactNode {
  const normalized = normalizeHandwritingDocument(document)
  return (
    <div
      className={css.preview}
      data-background={normalized.background}
      data-handwriting-preview="true"
      style={{ backgroundColor: normalized.paperColor }}
      dangerouslySetInnerHTML={{ __html: documentToSvg(normalized) }}
    />
  )
}

export function CardContentEditor({ t, content, onChange, onSave, onCancel, placeholder, hint, autoFocus = false, onPaste, submitOn = 'mod-enter' }: {
  readonly t: TranslateNS<'canvas'>
  readonly content: CardContent
  readonly onChange: (content: CardContent) => void
  readonly onSave: (content: CardContent) => void
  readonly onCancel: () => void
  readonly placeholder?: string | undefined
  readonly hint: string
  readonly autoFocus?: boolean
  readonly onPaste?: ((event: ReactClipboardEvent<HTMLTextAreaElement>) => void) | undefined
  readonly submitOn?: 'mod-enter' | 'auto-enter'
}): ReactNode {
  return (
    <div className={css.editor}>
      {content.kind === 'handwriting' ? (
        <HandwritingEditor document={normalizeHandwritingDocument(content.document)} onChange={document => { onChange({ kind: 'handwriting', document: document as unknown as JsonValue }) }} />
      ) : (
        <CardTextarea
          className={css.text}
          defaultValue={content.text}
          {...(placeholder === undefined ? {} : { placeholder })}
          submitOn={submitOn}
          blurSubmits={false}
          autoFocus={autoFocus}
          onTextChange={text => { onChange({ kind: 'text', text }) }}
          {...(onPaste === undefined ? {} : { onPaste })}
          onSubmit={text => { onSave({ kind: 'text', text }) }}
          onCancel={onCancel}
        />
      )}
      <div className={css.actions}>
        <span className={css.hint}>{hint}</span>
        <Button size="sm" onClick={onCancel}>{t('block.cancel')}</Button>
        <Button size="sm" variant="primary" disabled={!hasContent(content)} onClick={() => { onSave(content) }}>{t('block.save')}</Button>
      </div>
    </div>
  )
}
