import { describe, expect, it } from 'vitest'
import { assetDiscussionPrompt, type AssetDiscussionTopic } from '../src/client/discussion.ts'

const topics: AssetDiscussionTopic[] = [{ kind: 'goal' }, { kind: 'gap' }, { kind: 'allocation' }]

describe('asset discussion drafts', () => {
  it.each(topics.map(topic => [topic.kind, topic]))('reads current facts before discussing %s without writing goals', (_kind, topic) => {
    const prompt = assetDiscussionPrompt('portfolio-1', topic)
    expect(prompt).toContain('asset_read')
    expect(prompt).toContain('portfolio-1')
    expect(prompt).toContain('不要直接修改目标或资产')
    expect(prompt).toContain('等我明确确认后再使用 asset_profile')
    expect(prompt).toContain('不要默认生成多个候选方案')
    expect(prompt).not.toContain('2-3')
  })

  it('keeps category discussion tied to its goal and portfolio role', () => {
    const prompt = assetDiscussionPrompt('portfolio-1', { kind: 'category', key: 'equity', name: '权益' })
    expect(prompt).toContain('「权益」（equity）')
    expect(prompt).toContain('组合权重、收益贡献、资金进出和汇率影响')
    expect(prompt).toContain('不要仅因收益偏低就建议卖出')
    expect(prompt).toContain('不要直接修改目标或资产、执行交易')
  })

  it('starts goal review with one question instead of a full plan', () => {
    const prompt = assetDiscussionPrompt('portfolio-1', { kind: 'goal' })
    expect(prompt).toContain('view=goals')
    expect(prompt).toContain('不超过 5 行')
    expect(prompt).toContain('这笔资金近期是否要用、主要用途是什么')
    expect(prompt).toContain('不要一次展开多个章节')
    expect(prompt).not.toContain('最大可接受回撤')
    expect(prompt).not.toContain('长期期望年化')
  })
})
