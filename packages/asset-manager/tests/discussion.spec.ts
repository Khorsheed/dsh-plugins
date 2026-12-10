import { describe, expect, it } from 'vitest'
import { assetDiscussionPrompt, type AssetDiscussionTopic } from '../src/client/discussion.ts'

const topics: AssetDiscussionTopic[] = [{ kind: 'goal', confirmed: true }, { kind: 'gap' }, { kind: 'allocation' }]

describe('asset discussion drafts', () => {
  it.each(topics.map(topic => [topic.kind, topic]))('reads current facts before discussing %s without writing goals', (_kind, topic) => {
    const prompt = assetDiscussionPrompt('portfolio-1', topic)
    expect(prompt).toContain('asset_read')
    expect(prompt).toContain('portfolio-1')
    expect(prompt).toContain('不要直接修改目标或资产')
    expect(prompt).toContain('等我明确确认后再使用 asset_profile')
    expect(prompt).not.toContain('2-3')
  })

  it('keeps category discussion tied to its goal and portfolio role', () => {
    const prompt = assetDiscussionPrompt('portfolio-1', { kind: 'category', key: 'equity', name: '权益' })
    expect(prompt).toContain('「权益」（equity）')
    expect(prompt).toContain('组合权重、收益贡献、资金进出和汇率影响')
    expect(prompt).toContain('不要仅因收益偏低就建议卖出')
    expect(prompt).toContain('不要直接修改目标或资产、执行交易')
  })

  it('starts a new goal discussion without review or gap language', () => {
    const prompt = assetDiscussionPrompt('portfolio-1', { kind: 'goal', confirmed: false })
    expect(prompt).toContain('view=goals')
    expect(prompt).toContain('我想设定资产管理目标')
    expect(prompt).toContain('近期资金用途')
    expect(prompt).toContain('每次只问一个问题')
    expect(prompt).toContain('不要直接给出完整方案')
    expect(prompt).not.toContain('重新评估')
    expect(prompt).not.toContain('目标差距')
    expect(prompt).not.toContain('不要一次询问')
    expect(prompt.length).toBeLessThan(240)
  })

  it('reviews a confirmed goal with a brief gap summary', () => {
    const prompt = assetDiscussionPrompt('portfolio-1', { kind: 'goal', confirmed: true })
    expect(prompt).toContain('我想重新评估资产管理目标')
    expect(prompt).toContain('请简要说明目标与现状的差距')
    expect(prompt).toContain('保留未要求修改的现有设置')
    expect(prompt).toContain('每次只问一个问题')
    expect(prompt).not.toContain('我想设定资产管理目标')
    expect(prompt.length).toBeLessThan(240)
  })
})
