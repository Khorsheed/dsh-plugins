// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { QuoteMathText, splitQuoteMath } from '../src/client/math.tsx'

afterEach(cleanup)

describe('quote math delimiters', () => {
  it('recognizes dollar and backslash delimiters without losing surrounding prose', () => {
    expect(splitQuoteMath(String.raw`行内 $x^2$ 与 \(y^2\)，展示 $$z^2$$ 与 \[w^2\]。`)).toEqual([
      { text: '行内 ' },
      { tex: 'x^2', block: false },
      { text: ' 与 ' },
      { tex: 'y^2', block: false },
      { text: '，展示 ' },
      { tex: 'z^2', block: true },
      { text: ' 与 ' },
      { tex: 'w^2', block: true },
      { text: '。' },
    ])
  })

  it('does not mistake currency or escaped dollars for math', () => {
    expect(splitQuoteMath('价格 $5，再付 $6。')).toEqual([{ text: '价格 $5，再付 $6。' }])
    expect(splitQuoteMath(String.raw`保留 \$5 与 $x+\$5$`)).toEqual([
      { text: String.raw`保留 \$5 与 ` },
      { tex: String.raw`x+\$5`, block: false },
    ])
  })
})

describe('QuoteMathText', () => {
  it('renders inline and display TeX as MathML while preserving prose', () => {
    const { container } = render(<QuoteMathText text={String.raw`求 $\lim_{x\to 0}\frac{1-\cos x}{x^2}$ 与 $$x^2$$`} />)
    expect(container.querySelectorAll('math')).toHaveLength(2)
    expect(container.querySelectorAll('math[display="block"]')).toHaveLength(1)
    expect([...container.querySelectorAll('annotation[encoding="application/x-tex"]')].map(node => node.textContent)).toEqual([
      String.raw`\lim_{x\to 0}\frac{1-\cos x}{x^2}`,
      'x^2',
    ])
    expect(container.textContent).toContain('求 ')
    expect(container.textContent).toContain(' 与 ')
    expect(container.textContent).not.toContain('$')
  })

  it('keeps ordinary text and Markdown punctuation verbatim', () => {
    const { container } = render(<QuoteMathText text={'第一行\n*第二行*\n\n第三段'} />)
    expect(container.textContent).toBe('第一行\n*第二行*\n\n第三段')
    expect(container.querySelector('math')).toBeNull()
  })
})
