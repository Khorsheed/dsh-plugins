import type { ReactNode } from 'react'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { normalizeHandwritingDocument, type HandwritingDocument } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'
import { documentToSvg, handwritingPng } from '@khorsheed/dsh-client-ui-handwriting/src/render.ts'
import css from './LibraryPane.module.css'

export function HandwritingPreview({ document }: { document: HandwritingDocument }): ReactNode {
  const normalized = normalizeHandwritingDocument(document)
  return (
    <div
      className={css.handwritingPreview}
      data-background={normalized.background}
      data-handwriting-preview="true"
      style={{ backgroundColor: normalized.paperColor }}
      dangerouslySetInnerHTML={{ __html: documentToSvg(normalized) }}
    />
  )
}

export async function handwritingImage(document: HandwritingDocument): Promise<{ blob: Blob; data: string; document: JsonValue }> {
  const snapshot = normalizeHandwritingDocument(document)
  const blob = await handwritingPng(snapshot)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return { blob, data: btoa(binary), document: JSON.parse(JSON.stringify(snapshot)) as JsonValue }
}
