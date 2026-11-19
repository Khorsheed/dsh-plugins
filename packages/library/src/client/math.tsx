/**
 * TeX rendering for the pane: $…$ / $$…$$ / \(…\) / \[…\] segments in
 * coach-authored text (quiz prompts, options, explanations, station notes) render as MathML —
 * browser-native, so no KaTeX fonts or CSS need bundling.
 *
 * @module @khorsheed/dsh-library/client/math
 */
import { Fragment, useMemo, type ReactNode } from 'react'
import katex from 'katex'
import { splitMath } from '../math.ts'
import css from './LibraryPane.module.css'

export { splitBareMath, splitMath } from '../math.ts'

/** One TeX segment, rendered to MathML; falls back to the source text. */
export function Tex({ tex, block, displayStyle }: { tex: string; block?: boolean; displayStyle?: boolean }): ReactNode {
  const html = useMemo(() => {
    try {
      const source = displayStyle === true && block !== true ? `\\displaystyle ${tex}` : tex
      return katex.renderToString(source, { output: 'mathml', throwOnError: false, displayMode: block === true })
    } catch {
      return undefined
    }
  }, [tex, block, displayStyle])
  if (html === undefined) return <code>{tex}</code>
  return <span className={block === true ? css.mathBlock : undefined} dangerouslySetInnerHTML={{ __html: html }} />
}

/** Text with its TeX segments rendered; everything else plain. */
export function MathText({ text, displayStyle }: { text: string; displayStyle?: boolean }): ReactNode {
  const parts = useMemo(() => splitMath(text), [text])
  return (
    <>
      {parts.map((part, at) => part.tex === undefined
        ? <Fragment key={at}>{part.text}</Fragment>
        : <Tex key={at} tex={part.tex} {...(part.block === undefined ? {} : { block: part.block })} {...(displayStyle === undefined ? {} : { displayStyle })} />)}
    </>
  )
}
