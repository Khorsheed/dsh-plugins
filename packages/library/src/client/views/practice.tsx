import { useState, type ReactNode } from 'react'
import { PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import type { LibraryCardQuery, LibraryStationRef } from '../../types.ts'
import type { LibraryCardFilter } from '../store.ts'
import { queryForCards } from './cards.tsx'
import { StateLine, useLoad, value, type ViewProps } from '../ui.tsx'
import css from '../LibraryPane.module.css'

type PracticeOrder = 'random' | 'favorite' | 'recent' | 'weak'
type PracticeRange = 'filter' | 'all'

function practiceQuery(listed: LibraryCardQuery, order: PracticeOrder, count: number): Omit<LibraryCardQuery, 'projectId'> {
  const { projectId: _projectId, includeMastered: _includeMastered, ...rest } = listed
  return { ...rest, status: 'active', sort: order, limit: count }
}

/** Scope, count and order for one unscheduled flashcard round. */
export function PracticeSetupView({ p, projectId, station, filter, query = '' }: ViewProps & {
  projectId: string; station?: LibraryStationRef; filter: LibraryCardFilter; query?: string
}): ReactNode {
  const { t, actions, useStore } = p
  const rev = useStore(s => s.rev)
  const [range, setRange] = useState<PracticeRange>('filter')
  const [count, setCount] = useState(20)
  const [order, setOrder] = useState<PracticeOrder>('random')
  const noMastered = range === 'filter' && filter === 'mastered' && station === undefined
  const listed = queryForCards(projectId, range === 'filter' ? filter : 'all', station, range === 'filter' ? query : '')
  const practice = practiceQuery(listed, order, count)
  const candidates = useLoad(async () => {
    if (noMastered) return { cards: [], total: 0 }
    return value(p.listCards({ projectId, ...practice }))
  }, [projectId, station?.resourceId, station?.nodeId, filter, query, range, count, order, rev])
  const total = candidates.data?.cards.length ?? 0
  const orders: readonly { id: PracticeOrder; label: string }[] = [
    { id: 'random', label: t('practice.order.random') },
    { id: 'favorite', label: t('practice.order.favorite') },
    { id: 'recent', label: t('practice.order.recent') },
    { id: 'weak', label: t('practice.order.weak') },
  ]
  return (
    <>
      <PanelHeader
        title={t('practice.title')}
        meta={t('practice.subtitle')}
        onBack={() => { actions.pop() }}
        backLabel={t('action.back')}
        actions={[]}
        moreLabel={t('action.more')}
      />
      <div className={css.body}>
        <section className={css.practiceSection}>
          <h3 className={css.practiceSectionTitle}>{t('practice.scope')}<span>{t(station ? 'practice.scope.fixed' : 'practice.scope.inherit')}</span></h3>
          <div className={css.practiceScopeCard}>
            <div>
              <strong>{t(station ? 'practice.scope.station' : 'practice.scope.project')}</strong>
              <small>
                {station
                  ? t('practice.scope.stationDetail')
                  : range === 'all'
                    ? t('practice.scope.all')
                    : <>
                      {t('practice.scope.filter', { filter: t(`cards.filter.${filter}`) })}
                      {query.trim() && t('practice.scope.search', { query })}
                      {t('practice.scope.mastered')}
                    </>}
              </small>
            </div>
          </div>
          {station === undefined && (
            <div className={css.practiceChoices}>
              {(['filter', 'all'] as const).map(id => (
                <button key={id} type="button" className={css.practiceChoice} data-active={range === id ? 'true' : 'false'} onClick={() => { setRange(id) }}>
                  {t(`practice.range.${id}`)}
                </button>
              ))}
            </div>
          )}
        </section>
        <section className={css.practiceSection}>
          <h3 className={css.practiceSectionTitle}>{t('practice.count')}<span>{t('practice.countLimit')}</span></h3>
          <div className={css.practiceChoices}>
            {[10, 20, 50].map(value => (
              <button key={value} type="button" className={css.practiceChoice} data-active={count === value ? 'true' : 'false'} onClick={() => { setCount(value) }}>{t('practice.countOption', { count: String(value) })}</button>
            ))}
          </div>
        </section>
        <section className={css.practiceSection}>
          <h3 className={css.practiceSectionTitle}>{t('practice.order')}</h3>
          <div className={css.practiceChoices}>
            {orders.map(item => (
              <button key={item.id} type="button" className={css.practiceChoice} data-active={order === item.id ? 'true' : 'false'} onClick={() => { setOrder(item.id) }}>{item.label}</button>
            ))}
          </div>
        </section>
        <div className={css.notice}>{t('practice.notice')}</div>
        <StateLine loaded={candidates} t={t} />
        <div className={css.practiceFooter}>
          <button
            type="button"
            className={css.primary}
            disabled={candidates.data === undefined || total === 0}
            onClick={() => { actions.push({ view: 'review', projectId, ...(station ? { station } : {}), practice }) }}
          >{t('practice.start', { count: String(total) })}</button>
          <span className={css.muted}>{total === 0 && candidates.data !== undefined ? t('practice.empty') : t('practice.hint')}</span>
        </div>
      </div>
    </>
  )
}
