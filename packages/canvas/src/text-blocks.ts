export type TextBlock =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image'; readonly line: string; readonly src: string }

const LONE_IMAGE = /^\s*!\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?\s*\)\s*$/
const FENCE = /^\s{0,3}(`{3,}|~{3,})/

export function textBlocksOf(text: string): readonly TextBlock[] {
  const blocks: TextBlock[] = []
  let words: string[] = []
  let fence: string | undefined
  const flush = (): void => {
    const joined = words.join('\n').replace(/^\s*\n/, '').replace(/\n\s*$/, '')
    if (joined.trim().length > 0) blocks.push({ kind: 'text', text: joined })
    words = []
  }
  for (const line of text.split('\n')) {
    const opener = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      if (opener !== undefined && opener[0] === fence[0] && opener.length >= fence.length) fence = undefined
      words.push(line)
      continue
    }
    if (opener !== undefined) {
      fence = opener
      words.push(line)
      continue
    }
    const image = LONE_IMAGE.exec(line)
    const src = image?.[1]
    if (image !== null && src !== undefined) {
      flush()
      if (!src.startsWith('draw://')) blocks.push({ kind: 'image', line, src })
      continue
    }
    words.push(line)
  }
  flush()
  return blocks
}

/** Drop legacy draw:// pointer lines while leaving fenced code and text images intact. */
export function withoutDrawLines(text: string, mark = ''): string {
  let fence: string | undefined
  const kept: string[] = []
  for (const line of text.split('\n')) {
    const opener = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      if (opener !== undefined && opener[0] === fence[0] && opener.length >= fence.length) fence = undefined
      kept.push(line)
      continue
    }
    if (opener !== undefined) fence = opener
    const src = fence === undefined ? LONE_IMAGE.exec(line)?.[1] : undefined
    if (src?.startsWith('draw://') === true) {
      if (mark !== '') kept.push(mark)
      continue
    }
    kept.push(line)
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
