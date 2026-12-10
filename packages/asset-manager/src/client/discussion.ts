export type AssetDiscussionTopic =
  | { readonly kind: 'goal'; readonly confirmed: boolean }
  | { readonly kind: 'gap' }
  | { readonly kind: 'allocation' }
  | { readonly kind: 'category'; readonly key: string; readonly name: string }

export function assetDiscussionPrompt(portfolioId: string, topic: AssetDiscussionTopic): string {
  if (topic.kind === 'goal') {
    const request = topic.confirmed
      ? '我想重新评估资产管理目标，请简要说明目标与现状的差距。'
      : '我想设定资产管理目标，请先从近期资金用途开始讨论。'
    const preserve = topic.confirmed ? '，并保留未要求修改的现有设置' : ''
    return `请用 asset_read（view=goals）读取组合 ${portfolioId} 的目标和现状。${request}每次只问一个问题，等我回答后再继续，不要直接给出完整方案。不要直接修改目标或资产；如需保存目标，等我明确确认后再使用 asset_profile${preserve}。`
  }
  const read = `请先 asset_read 使用 view=goals 读取组合 ${portfolioId} 的当前目标、实际收益、结构和最近操作。`
  const guard = '默认先用不超过 5 行说明事实、假设和数据缺口，再只问一个后续问题，等我回答后继续；不要默认生成多个候选方案，也不要一次展开多个章节、完整配置方案或主动延伸到税务和产品研究。不要直接修改目标或资产、执行交易；如需保存目标，等我明确确认后再使用 asset_profile，并保留未要求删除的现有目标与约束。'
  if (topic.kind === 'gap') return `${read}请分析实际表现与已确认目标的差距，先说明整体差距，再只选一个最重要的类别或数据缺口解释。需要继续讨论时，只问一个后续问题，不同时给出资产结构调整和目标调整两套完整方案。${guard}`
  if (topic.kind === 'allocation') return `${read}请结合当前目标和实际资产结构，先说明一个最值得关注的配置偏离，以及它与收益目标差距的关系。不要把比例偏离直接等同于调仓建议；需要继续时，只问一个后续问题。${guard}`
  return `${read}请分析「${topic.name}」（${topic.key}）目前表现与类别目标的差距，先说明实际收益、组合权重、收益贡献、资金进出和汇率影响，再解释一个最可能的原因。不要仅因收益偏低就建议卖出；需要继续时，只问一个后续问题。${guard}`
}
