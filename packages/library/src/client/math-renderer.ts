import katex from 'katex'

export function renderMath(tex: string, block?: boolean, displayStyle?: boolean): string | undefined {
  try {
    const source = displayStyle === true && block !== true ? `\\displaystyle ${tex}` : tex
    return katex.renderToString(source, { output: 'mathml', throwOnError: false, displayMode: block === true })
  } catch {
    return undefined
  }
}
