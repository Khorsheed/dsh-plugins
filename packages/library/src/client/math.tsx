/**
 * TeX rendering for the pane: $…$ / $$…$$ / \(…\) / \[…\] segments in
 * coach-authored text (quiz prompts, options, explanations, station notes) render as MathML —
 * browser-native, so no KaTeX fonts or CSS need bundling.
 *
 * @module @khorsheed/dsh-library/client/math
 */
import { Fragment, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { splitMath } from '../math.ts'
import css from './LibraryPane.module.css'

export { splitBareMath, splitMath } from '../math.ts'

type Renderer = typeof import('./math-renderer.ts')['renderMath']
let renderer: Renderer | undefined
let pending = false
let failed = false
let retries = 0
let timer: ReturnType<typeof setTimeout> | undefined
const readers = new Set<() => void>()
const notices = new Set<() => void>()

function notify(): void {
  for (const listener of notices) listener()
  for (const listener of readers) listener()
}

// One download and one retry schedule across the entire paper, including
// review cards and answer previews. Never reload the editor to recover TeX.
function loadRenderer(): void {
  if (renderer || pending) return
  clearTimeout(timer)
  pending = true
  void import('./math-renderer.ts').then(module => {
    renderer = module.renderMath
    pending = failed = false
    notify()
  }, () => {
    pending = false
    failed = true
    if (readers.size && retries < 2) timer = setTimeout(loadRenderer, ++retries === 1 ? 1000 : 4000)
    notify()
  })
}

export function preloadMath(prompts: readonly { prompt: string }[] | undefined): void {
  if (!failed && prompts?.some(q => splitMath(q.prompt).some(part => part.tex !== undefined))) loadRenderer()
}

export function retryMath(): void {
  if (!readers.size || !failed || pending) return
  retries = 0
  loadRenderer()
}

function visible(): void {
  if (document.visibilityState === 'visible') retryMath()
}

function subscribe(listener: () => void): () => void {
  if (renderer) return () => {}
  readers.add(listener)
  if (readers.size === 1) {
    window.addEventListener('online', retryMath)
    document.addEventListener('visibilitychange', visible)
    retries = 0
    loadRenderer()
    notify()
  }
  return () => {
    readers.delete(listener)
    if (readers.size) return
    clearTimeout(timer)
    window.removeEventListener('online', retryMath)
    document.removeEventListener('visibilitychange', visible)
    notify()
  }
}

function watchFailure(listener: () => void): () => void {
  notices.add(listener)
  return () => { notices.delete(listener) }
}

export function MathRetry({ label }: { label: string }): ReactNode {
  const unavailable = useSyncExternalStore(watchFailure, () => failed && readers.size > 0, () => false)
  return unavailable ? <button type="button" className={css.notice} onClick={retryMath}>{label}</button> : null
}

/** One TeX segment, rendered to MathML as soon as the renderer is available. */
export function Tex({ tex, block, displayStyle }: { tex: string; block?: boolean; displayStyle?: boolean }): ReactNode {
  const renderMath = useSyncExternalStore(subscribe, () => renderer, () => renderer)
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
