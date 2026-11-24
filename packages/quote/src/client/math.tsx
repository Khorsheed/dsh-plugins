/** Minimal TeX rendering for quoted text; all other content remains verbatim. */
import { Fragment, useMemo, type ReactNode } from 'react'
import katex from 'katex'
import css from './QuoteBody.module.css'

interface MathPart {
  readonly text?: string
  readonly tex?: string
  readonly block?: boolean
}

interface Delimiter {
  readonly close: string
  readonly block: boolean
  readonly inlineDollar?: boolean
}

function escaped(text: string, at: number): boolean {
  let slashes = 0
  for (let index = at - 1; index >= 0 && text[index] === '\\'; index -= 1) slashes += 1
  return slashes % 2 === 1
}

function openingAt(text: string, at: number): Delimiter | undefined {
  if (escaped(text, at)) return undefined
  if (text.startsWith('$$', at)) return { close: '$$', block: true }
  if (text.startsWith('\\[', at)) return { close: '\\]', block: true }
  if (text.startsWith('\\(', at)) return { close: '\\)', block: false }
  if (text[at] === '$' && text[at + 1] !== undefined) return { close: '$', block: false, inlineDollar: true }
  return undefined
}

function closingAt(text: string, from: number, delimiter: Delimiter): number {
  for (let at = from + 1; at < text.length; at += 1) {
    if (delimiter.inlineDollar === true && text[at] === '\n') return -1
    if (!text.startsWith(delimiter.close, at) || escaped(text, at)) continue
    if (delimiter.inlineDollar === true && /\d/.test(text[at + delimiter.close.length] ?? '')) continue
    return at
  }
  return -1
}

/** Split quoted prose into literal runs and $…$ / $$…$$ / \(…\) / \[…\] TeX segments. */
export function splitQuoteMath(text: string): readonly MathPart[] {
  const parts: MathPart[] = []
  let plainFrom = 0
  let at = 0
  while (at < text.length) {
    const delimiter = openingAt(text, at)
    if (delimiter === undefined) { at += 1; continue }
    const contentFrom = at + (delimiter.close === '\\)' || delimiter.close === '\\]' ? 2 : delimiter.close.length)
    const close = closingAt(text, contentFrom, delimiter)
    if (close < 0) { at += delimiter.close === '$$' ? 2 : 1; continue }
    if (at > plainFrom) parts.push({ text: text.slice(plainFrom, at) })
    parts.push({ tex: text.slice(contentFrom, close), block: delimiter.block })
    at = close + delimiter.close.length
    plainFrom = at
  }
  if (plainFrom < text.length) parts.push({ text: text.slice(plainFrom) })
  return parts
}

/** One TeX segment as browser-native MathML, with source text as the internal-error fallback. */
function Tex({ tex, block }: { tex: string; block: boolean }): ReactNode {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, { output: 'mathml', throwOnError: false, displayMode: block })
    } catch {
      return undefined
    }
  }, [tex, block])
  if (html === undefined) return <code>{tex}</code>
  return <span className={block ? css.display : undefined} dangerouslySetInnerHTML={{ __html: html }} />
}

/** Render only TeX segments in quoted text, preserving every other character and line break. */
export function QuoteMathText({ text }: { text: string }): ReactNode {
  const parts = useMemo(() => splitQuoteMath(text), [text])
  return (
    <>
      {parts.map((part, at) => part.tex === undefined
        ? <Fragment key={at}>{part.text}</Fragment>
        : <Tex key={at} tex={part.tex} block={part.block === true} />)}
    </>
  )
}
