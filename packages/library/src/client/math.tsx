/**
 * TeX rendering for the pane: $…$ / $$…$$ / \(…\) / \[…\] segments in
 * coach-authored text (quiz prompts, options, explanations, station notes) render as MathML —
 * browser-native, so no KaTeX fonts or CSS need bundling.
 *
 * @module @khorsheed/dsh-library/client/math
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { splitMath } from '../math.ts'
import css from './LibraryPane.module.css'

export { splitBareMath, splitMath } from '../math.ts'

type Renderer = typeof import('./math-renderer.ts')['renderMath']
let renderer: Renderer | undefined
let loadingRenderer: Promise<Renderer> | undefined

function loadRenderer(): Promise<Renderer> {
  loadingRenderer ??= import('./math-renderer.ts').then(module => {
    renderer = module.renderMath
    return renderer
  }).finally(() => { loadingRenderer = undefined })
  return loadingRenderer
}

/** One TeX segment, rendered to MathML as soon as the renderer is available. */
export function Tex({ tex, block, displayStyle }: { tex: string; block?: boolean; displayStyle?: boolean }): ReactNode {
  const [renderMath, setRenderMath] = useState(() => renderer)
  useEffect(() => {
    if (renderMath !== undefined) return
    let current = true
    void loadRenderer().then(render => { if (current) setRenderMath(() => render) }, () => {})
    return () => { current = false }
  }, [renderMath])
  const html = useMemo(() => renderMath?.(tex, block, displayStyle), [renderMath, tex, block, displayStyle])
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
