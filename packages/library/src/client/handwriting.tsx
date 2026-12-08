import { memo, type ReactNode } from 'react'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { normalizeHandwritingDocument, type HandwritingDocument, type HandwritingImage } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'
import { documentToSvg, handwritingPng } from '@khorsheed/dsh-client-ui-handwriting/src/render.ts'
import css from './LibraryPane.module.css'

export const HandwritingPreview = memo(function HandwritingPreview({ document }: { document: HandwritingDocument }): ReactNode {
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
})

async function imageData(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

export async function handwritingImage(document: HandwritingDocument): Promise<{ blob: Blob; data: string; document: JsonValue }> {
  const snapshot = normalizeHandwritingDocument(document)
  const blob = await handwritingPng(snapshot)
  return { blob, data: await imageData(blob), document: JSON.parse(JSON.stringify(snapshot)) as JsonValue }
}

export interface HandwritingPaperEntry {
  readonly id: string
  readonly number: number
  readonly revision: number
  readonly document: HandwritingDocument
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** One coach-facing contact sheet; the vector documents remain the durable answers. */
export async function handwritingPaperImage(entries: readonly HandwritingPaperEntry[]): Promise<{ blob: Blob; data: string }> {
  if (entries.length === 0) throw new Error('no handwritten answers for this paper')
  const labelHeight = 48
  const gap = 16
  const width = 960
  const sections = entries.map(entry => ({ ...entry, document: normalizeHandwritingDocument(entry.document) }))
  const totalHeight = sections.reduce((sum, entry) => sum + labelHeight + entry.document.height + gap, -gap)
  const scale = Math.min(1, 8192 / totalHeight, Math.sqrt(16_000_000 / (width * totalHeight)))
  let y = 0
  const images: HandwritingImage[] = sections.map(entry => {
    const height = labelHeight + entry.document.height
    const content = documentToSvg(entry.document).replace('<svg ', `<svg y="${labelHeight}" `)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${entry.document.paperColor}"/><text x="24" y="31" font-family="sans-serif" font-size="20" fill="#525a68">第 ${entry.number} 题 · ${escape(entry.id)} · r${entry.revision}</text>${content}</svg>`
    const image = { id: `paper-${entry.id}`, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, x: 0, y: y * scale, width: width * scale, height: height * scale }
    y += height + gap
    return image
  })
  const blob = await handwritingPng({
    version: 1, width: width * scale, height: totalHeight * scale,
    background: 'plain', paperColor: '#ffffff', strokes: [], images,
  }, src => src)
  return { blob, data: await imageData(blob) }
}
