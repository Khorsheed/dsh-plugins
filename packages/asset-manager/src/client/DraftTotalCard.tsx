import type { ReactNode } from 'react'
import { assetDraftSummary } from '../analysis.ts'
import { isReconciliationAccount } from '../draft-entries.ts'
import type { AssetImportDraft } from '../types.ts'
import { money, shortDate } from './format.ts'
import css from './AssetPanel.module.css'

export function DraftTotalCard({ draft, refreshing, refreshedAt, errors, onRefresh }: {
  readonly draft: AssetImportDraft
  readonly refreshing: boolean
  readonly refreshedAt?: string | undefined
  readonly errors: readonly string[]
  readonly onRefresh: () => void
}): ReactNode {
  const summary = assetDraftSummary(draft.accounts)
  const included = draft.accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal !== false).length
  return <section className={css.reviewTotalCard} aria-label="预计入账合计">
    <div className={css.reviewTotalMain}><div><span className={css.reviewTotalLabel}>预计入账合计</span><strong className={css.reviewTotalValue} aria-live="polite">{money(summary.totalValue)}</strong><p className={css.reviewTotalNote}>{summary.unconvertedAccounts > 0 ? `${summary.unconvertedAccounts} 个已纳入账户缺少人民币估值，请校正汇率或取消纳入。` : '人民币可折算合计，持仓不重复计算。'}</p></div><span className={`${css.reviewTotalState} ${summary.unconvertedAccounts === 0 ? css.reviewTotalDone : ''}`}>{included} 个账户纳入</span></div>
    <div className={css.reviewMarketLine}><span>{refreshing ? '正在自动查询行情与汇率…' : refreshedAt === undefined ? '股价与汇率可直接校正，修改后立即更新合计。' : `行情与汇率已更新 · ${shortDate(refreshedAt)}`}</span><button type="button" className={css.sourceLink} disabled={refreshing} onClick={onRefresh}>{refreshing ? '查询中…' : '重新查询'}</button></div>
    {errors.length > 0 && <div className={css.warning} title={errors.join('\n')}>部分行情或汇率暂时未获取，已保留截图金额。可重新查询，或在对应行手动校正。</div>}
  </section>
}
