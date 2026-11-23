import type { MessagesSearchRequest } from '../types.ts'
import type { InspectorTabProps } from './contract.ts'
import css from './TokenView.module.css'

type T = InspectorTabProps['t']

/** Auxiliary request facts only: the official event has no response usage to total. */
export function SearchFacts({ requests, t }: { readonly requests: readonly MessagesSearchRequest[]; readonly t: T }) {
  if (requests.length === 0) return null
  return <details className={css.searchFacts}>
    <summary>{t('search.messages', { count: String(requests.length) })}</summary>
    <p className={css.searchNote}>{t('search.requestOnly')}</p>
    <div className={css.searchList}>
      {requests.map((request, index) => <section key={request.seq ?? `${request.at ?? 'unknown'}:${index}`}>
        <div className={css.searchMeta}><span>{t('search.endpoint')}</span><code>{request.endpoint}</code></div>
        <div className={css.searchMeta}><span>{t('search.apiVersion')}</span><code>{request.apiVersion}</code></div>
        <div className={css.searchMeta}><span>{t('search.model')}</span><code>{request.model ?? '—'}</code></div>
        <div className={css.searchMeta}>
          {request.maxTokens !== undefined && <span>{t('search.maxTokens', { count: String(request.maxTokens) })}</span>}
          {request.maxUses !== undefined && <span>{t('search.maxUses', { count: String(request.maxUses) })}</span>}
        </div>
        <details>
          <summary>{t('search.raw')}</summary>
          <pre className={css.searchBody}>{JSON.stringify(request.body, null, 2)}</pre>
        </details>
      </section>)}
    </div>
  </details>
}
