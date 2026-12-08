import type { ReactNode } from 'react'
import { assetDraftSummary } from '../analysis.ts'
import { assetDraftFxProjectedTotal } from '../draft-fx.ts'
import type { AssetDraftFxConversion, AssetImportDraft } from '../types.ts'
import { money } from './format.ts'
import css from './AssetPanel.module.css'

export function DraftTotalCard({ draft, preview, appliedConversions, stale, busy, onPreview, onApply }: {
  readonly draft: AssetImportDraft
  readonly preview?: readonly AssetDraftFxConversion[] | undefined
  readonly appliedConversions: readonly AssetDraftFxConversion[]
  readonly stale: boolean
  readonly busy: boolean
  readonly onPreview: () => void
  readonly onApply: () => void
}): ReactNode {
  const summary = assetDraftSummary(draft.accounts)
  const hasForeign = draft.accounts.some(account => account.includedInTotal !== false && (account.valueInBase === undefined && account.valuationCurrency !== 'CNY' || (account.positions ?? []).some(position => position.includedInTotal !== false && position.valueInBase === undefined && position.value !== undefined && (position.currency ?? position.currencyExposure ?? account.valuationCurrency) !== 'CNY')))
  const projected = assetDraftFxProjectedTotal(draft.accounts, preview ?? [])
  const appliedBase = appliedConversions.filter(conversion => conversion.positionKey === undefined).reduce((sum, conversion) => sum + conversion.baseValue, 0)
  const hasFxEvidence = draft.accounts.some(account => account.fxConversion !== undefined || (account.positions ?? []).some(position => position.fxConversion !== undefined))
  const applied = appliedConversions.length > 0 || hasFxEvidence
  return <section className={`${css.reviewTotalCard} ${preview === undefined ? '' : css.reviewTotalExpanded}`} aria-label="预计入账合计">
    <div className={css.reviewTotalMain}><div><span className={css.reviewTotalLabel}>{applied ? '预计入账合计 · 已采用参考汇率' : '当前已折算合计 · 随操作更新'}</span><strong className={css.reviewTotalValue} aria-live="polite">{money(summary.totalValue)}</strong><p className={css.reviewTotalNote}>{applied ? `${appliedBase > 0 ? `已包含折算增量 ${money(appliedBase)}` : '外币已按参考汇率折算'}；金额修改会同步更新。` : '未折算项暂不包含；账户分类不会影响合计。'}</p></div><span className={`${css.reviewTotalState} ${applied && !stale ? css.reviewTotalDone : ''}`}>{stale ? '需要重新预览' : applied ? '折算已采用' : '有外币待折算'}</span></div>
    {(hasForeign || applied || stale) && <div className={css.reviewFxCallout}><span>{stale ? '草稿已变化，请重新预览折算' : applied ? `外币已按参考汇率折算${appliedBase > 0 ? `，增加 ${money(appliedBase)}` : ''}` : summary.unconvertedAccounts > 0 ? `${summary.unconvertedAccounts} 个账户未折算，暂不计入合计` : '部分持仓尚未折算，暂不计入合计'}</span><button type="button" className={css.primary} disabled={busy} onClick={onPreview}>{busy ? '查询中…' : stale ? '重新预览' : applied ? '查看折算依据' : '预览外币折算'}</button></div>}
    {preview !== undefined && (
      <div className={css.reviewFxPreview}>
        <div className={css.previewTotal}><span>采用后预计合计</span><strong>{money(projected)}</strong></div>
        {preview.length === 0 ? (
          <div className={css.warning}>未获取可用汇率，原币金额仍保留。</div>
        ) : (
          preview.map(conversion => <div className={css.quoteCard} key={`${conversion.accountKey}:${conversion.positionKey ?? 'account'}`}><div><b>{conversion.name}</b><div className={css.quoteFormula}><span>{money(conversion.nativeValue, conversion.currency)} × {conversion.rate}</span><strong>{money(conversion.baseValue)}</strong></div><div className={css.quoteMeta}>{conversion.positionKey === undefined ? '账户折算' : '持仓折算'} · {conversion.source} · 汇率日期 {conversion.asOf}</div></div></div>)
        )}
        <div className={css.previewActions}><span>公开参考汇率 · 原币金额、数量和币种不变</span><button type="button" className={css.primary} disabled={busy || preview.length === 0 || stale} onClick={onApply}>采用这些汇率</button></div>
      </div>
    )}
  </section>
}
