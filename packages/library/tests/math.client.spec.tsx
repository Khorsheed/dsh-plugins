// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { splitBareMath, splitMath } from '../src/math.ts'
import { MathText, Tex } from '../src/client/math.tsx'
import { zh } from '../src/client/locales.ts'
import { QuizView } from '../src/client/views/quiz.tsx'
import type { ViewProps } from '../src/client/ui.tsx'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as TranslateNS<'library'>

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup() })

describe('library math delimiters', () => {
  it('recognizes dollar and backslash delimiters without losing the surrounding prose', () => {
    expect(splitMath(String.raw`行内 $x^2$ 与 \(y^2\)，展示 $$z^2$$ 与 \[w^2\]。`)).toEqual([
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
    expect(splitMath('价格 $5，再付 $6。')).toEqual([{ text: '价格 $5，再付 $6。' }])
    expect(splitMath('保留空格 $ x $')).toEqual([{ text: '保留空格 ' }, { tex: ' x ', block: false }])
    expect(splitMath(String.raw`价格 \$5，公式 $x+\$5$`)).toEqual([
      { text: String.raw`价格 \$5，公式 ` },
      { tex: String.raw`x+\$5`, block: false },
    ])
  })

  it('keeps literal prose and its boundary spaces out of TeX', () => {
    expect(splitBareMath('一阶求导得 2x+x\\frac{dy}{dx}=0，代入点（1,1），得 \\frac{dy}{dx}=-1')).toEqual([
      { text: '一阶求导得 ' },
      { tex: '2x+x\\frac{dy}{dx}=0' },
      { text: '，代入点（' },
      { tex: '1,1' },
      { text: '），得 ' },
      { tex: '\\frac{dy}{dx}=-1' },
    ])
    expect(splitBareMath('\\text{中文}')).toEqual([{ tex: '\\text{中文}' }])
    expect(splitBareMath('\\begin{aligned}一&=1\\\\二&=2\\end{aligned}')).toEqual([{ tex: '\\begin{aligned}一&=1\\\\二&=2\\end{aligned}' }])
  })

  it('renders every supported delimiter, including block math', async () => {
    const { container } = render(<MathText text={String.raw`$x$、\(y\)、$$z$$、\[w\]`} />)
    await waitFor(() => { expect(container.querySelectorAll('math')).toHaveLength(4) })
    expect(container.querySelectorAll('math[display="block"]')).toHaveLength(2)
    expect(container.querySelector('.katex-error')).toBeNull()
  })
})

describe('library math typesetting', () => {
  it('uses display style for answer operators and fractions without turning them into block paragraphs', async () => {
    const { container } = render(<Tex tex={String.raw`\lim_{x\to 0^-}f(x)=\sum_{i=1}^{n}\frac{1}{i}`} displayStyle />)
    await waitFor(() => { expect(container.querySelector('munder')).not.toBeNull() })
    expect(container.querySelector('munderover')).not.toBeNull()
    expect(container.querySelector('mfrac')).not.toBeNull()
    expect(container.querySelector('mstyle[displaystyle="true"]')).not.toBeNull()
    expect(container.querySelector('math[display="block"]')).toBeNull()
  })

  it('previews learner math with display style and hard input lines', async () => {
    const ok = <T,>(inner: T) => Promise.resolve({ ok: true, value: { ok: true, ...inner } })
    const p = {
      t,
      actions: { pop: vi.fn(), replace: vi.fn() },
      getAssessment: () => ok({ assessment: { id: 'math-quiz', type: 'quiz', scope: {}, questions: [{ id: 'limit', kind: 'fill', prompt: '求极限', answer: '-1', target: { kind: 'topic' }, evidence: { kind: 'knowledge' } }] } }),
      getProject: () => ok({ project: { template: 'subject' } }),
      getSitting: () => ok({}),
      useStore: (selector: (state: { rev: number }) => unknown) => selector({ rev: 0 }),
      listAttempts: () => Promise.resolve({ ok: true, value: { attempts: [] } }),
    } as unknown as ViewProps['p']
    render(<QuizView p={p} projectId="math" resourceId={undefined} quizId="math-quiz" />)
    const box = await screen.findByRole('textbox')
    fireEvent.change(box, { target: { value: String.raw`\lim_{x\to 0^-}f(x) =` } })
    const preview = screen.getByText('预览').parentElement!
    expect(preview.querySelector('munder')).not.toBeNull()
    expect(preview.querySelector('msub')).toBeNull()
    expect(preview.querySelector('.katex-error')).toBeNull()

    fireEvent.change(box, { target: { value: String.raw`\(\lim_{x\to 0^+}f(x)\)` } })
    expect(preview.querySelector('munder')).not.toBeNull()
    expect(preview.querySelector('.katex-error')).toBeNull()

    fireEvent.change(box, { target: { value: '价格 $5，再付 $6' } })
    expect(screen.queryByText('预览')).toBeNull()

    fireEvent.change(box, { target: { value: '一阶 \\frac{dy}{dx}=0\n\n二阶 \\frac{d^2y}{dx^2}' } })
    const multiline = screen.getByText('预览').parentElement!
    expect(multiline.querySelectorAll('[class*="answerPreviewLine"]')).toHaveLength(3)
    expect(multiline.querySelectorAll('math')).toHaveLength(2)
    expect(multiline.querySelector('.katex-error')).toBeNull()

    fireEvent.change(box, { target: { value: '一阶求导得 2x\\frac{dy}{dx}=0，得 \\frac{dy}{dx}=-1' } })
    const spaced = screen.getByText('预览').parentElement!
    expect([...spaced.querySelectorAll('[class*="answerPreviewText"]')].map(element => element.textContent)).toEqual(['一阶求导得 ', '，得 '])
    expect(spaced.querySelectorAll('math')).toHaveLength(2)
    expect(spaced.querySelector('.katex-error')).toBeNull()

    fireEvent.change(box, { target: { value: String.raw`\begin{aligned}
a&=1\\
b&=2
\end{aligned}` } })
    const aligned = screen.getByText('预览').parentElement!
    expect(aligned.querySelectorAll('[class*="answerPreviewLine"]')).toHaveLength(1)
    expect(aligned.querySelector('mtable')).not.toBeNull()
    expect(aligned.querySelector('.katex-error')).toBeNull()
  })
})
