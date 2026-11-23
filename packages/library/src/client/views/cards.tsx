/**
 * 知识卡片: one card surface shared by the project catalog and station records,
 * with learner-state filters, bookmarks and two clear entries into flashcards.
 *
 * @module @khorsheed/dsh-library/client/views/cards
 */
import { useState, type ReactNode } from 'react'
import { ChipRow, PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import type { LibraryCard, LibraryCardQuery, LibraryStationRef } from '../../types.ts'
import type { LibraryCardFilter } from '../store.ts'
import { IconSearchOutlineMedium } from '../icons.tsx'
import { IconStarMedium } from '../icons-local.tsx'
import { BoxDots, daysUntil, Highlight, outcome, shortGloss, StateLine, useLoad, value, type ViewProps } from '../ui.tsx'
import { MathText } from '../math.tsx'
import css from '../LibraryPane.module.css'

const FILTERS: readonly LibraryCardFilter[] = ['all', 'favorite', 'due', 'weak', 'mastered']

/** The list query shared by the catalog and the practice setup's 跟随列表筛选. */
export function queryForCards(projectId: string, filter: LibraryCardFilter, station: LibraryStationRef | undefined, query = ''): LibraryCardQuery {
  return {
    projectId,
    ...station,
    ...(filter === 'all' || filter === 'favorite' ? { includeMastered: true, sort: 'recent' as const } : {}),
    ...(filter === 'favorite' ? { favorite: true } : {}),
    ...(filter === 'due' ? { due: true, sort: 'due' as const } : {}),
    ...(filter === 'weak' ? { weakMin: 2, sort: 'weak' as const } : {}),
    ...(filter === 'mastered' ? { status: 'mastered' as const, sort: 'recent' as const } : {}),
    ...(query.trim() === '' ? {} : { query }),
  }
}

/** The project's knowledge cards. */
export function CardsView({ p, projectId, filter, station }: ViewProps & { projectId: string; filter: LibraryCardFilter; station?: LibraryStationRef }): ReactNode {
  const { t, actions, useStore } = p
  const rev = useStore(s => s.rev)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | undefined>()
  const project = useLoad(() => outcome(p.getProject(projectId)), [projectId, rev])
  const listed = queryForCards(projectId, filter, station, query)
  const cards = useLoad(() => value(p.listCards(listed)), [projectId, station?.resourceId, station?.nodeId, filter, query, rev])
  const due = useLoad(() => value(p.listCards({ projectId, ...station, due: true, limit: 0 })), [projectId, station?.resourceId, station?.nodeId, rev])
  const resources = new Map((project.data?.resources ?? []).map(resource => [resource.id, resource.title]))

  return (
    <>
      <PanelHeader
        title={t(station ? 'cards.station' : 'cards.title')}
        meta={cards.data === undefined ? undefined : String(cards.data.total)}
        onBack={() => { actions.pop() }}
        backLabel={t('action.back')}
        actions={[
          { id: 'search', label: t('cards.search'), icon: <IconSearchOutlineMedium />, pressed: searching, onSelect: () => { setSearching(!searching); setQuery('') } },
        ]}
        moreLabel={t('action.more')}
      />
      {searching
        ? (
          <div className={css.searchRow}>
            <input className={css.input} autoFocus value={query} placeholder={t('cards.searchPlaceholder')} onChange={event => { setQuery(event.target.value) }} />
          </div>
        )
        : (
          <ChipRow
            label={t('cards.filters')}
            chips={FILTERS.map(id => ({ id, label: t(`cards.filter.${id}`) }))}
            value={filter}
            onSelect={next => { actions.replace({ view: 'cards', projectId, filter: next, ...(station ? { station } : {}) }) }}
          />
        )}
      <div className={css.body}>
        <StateLine loaded={cards} t={t} />
        {due.error && <StateLine loaded={due} t={t} />}
        {cards.data !== undefined && due.data !== undefined && (cards.data.total > 0 || due.data.total > 0) && (
          <CardReviewBar
            p={p}
            total={cards.data.total}
            due={due.data.total}
            onReview={() => { actions.push({ view: 'review', projectId, ...(station ? { station } : {}) }) }}
            onPractice={() => { actions.push({ view: 'practice', projectId, filter, ...(query.trim() ? { query } : {}), ...(station ? { station } : {}) }) }}
          />
        )}
        {cards.data !== undefined && cards.data.cards.length === 0 && <div className={css.muted}>{t('cards.empty')}</div>}
        <div className={css.cardList}>
          {(cards.data?.cards ?? []).map(card => (
            <CardRow
              key={card.id}
              p={p}
              projectId={projectId}
              card={card}
              bookTitle={card.resourceId === undefined ? undefined : resources.get(card.resourceId)}
              open={open === card.id}
              onToggle={() => { setOpen(open === card.id ? undefined : card.id) }}
            />
          ))}
        </div>
      </div>
    </>
  )
}

/** Scheduled review or an unscheduled flashcard round over the current scope. */
export function CardReviewBar({ p, total, due, onReview, onPractice }: ViewProps & {
  total: number; due: number; onReview: () => void; onPractice: () => void
}): ReactNode {
  const { t } = p
  return (
    <section className={css.deckPanel} aria-label={t('cards.deckActions')}>
      <div className={css.deckStats}>
        <strong>{t('cards.deckSummary', { total: String(total), due: String(due) })}</strong>
      </div>
      <div className={css.deckActions}>
        <button type="button" className={css.secondary} disabled={total === 0} onClick={onPractice}>{t('cards.practice')}</button>
        <button type="button" className={css.primary} disabled={due === 0} onClick={onReview}>{t('cards.reviewCount', { count: String(due) })}</button>
      </div>
      <div className={css.muted}>{t('cards.practiceHint')}</div>
    </section>
  )
}

/** One card; project and station lists share this front/back surface. */
export function CardRow({ p, projectId, card, bookTitle, open, onToggle, showBook = true, isNew = false, children }: {
  p: ViewProps['p']
  projectId: string
  card: LibraryCard
  bookTitle?: string | undefined
  open: boolean
  onToggle: () => void
  showBook?: boolean
  isNew?: boolean
  children?: ReactNode
}): ReactNode {
  const { t } = p
  const due = daysUntil(card.mastery.dueAt)
  const reviews = card.mastery.reviews ?? 0
  const recalled = card.mastery.recalled ?? 0
  const history = sourceHistory(card, t)
  return (
    <article className={css.cardRow} data-open={open ? 'true' : 'false'} data-new={isNew || undefined} data-favorite={card.favorite === true ? 'true' : 'false'}>
      <FavoriteButton p={p} projectId={projectId} card={card} />
      <button type="button" className={css.cardMain} onClick={onToggle} aria-expanded={open}>
        <span className={css.cardTop}>
          <span className={css.cardFront}>
            <span className={css.cardField}>{t('cards.front')}</span>
            <span className={card.kind === 'word' ? css.term : css.concept}><MathText text={card.term} /></span>
          </span>
          <span className={css.recallStat}>{reviews === 0 ? t('cards.newUnreviewed') : t('cards.recalledStats', { recalled: String(recalled), reviews: String(reviews) })}</span>
        </span>
        <span className={css.cardBackPreview}>
          <span className={css.cardField}>{t('cards.back')}</span>
          <span className={css.cardGloss}><MathText text={shortGloss(card.gloss, 72)} /></span>
        </span>
        <span className={css.chips}>
          {showBook && <span className={css.chip}>{bookTitle ?? t('cards.projectLevel')}</span>}
          <span className={css.cardHistory}>{history}</span>
          <span className={css.chipPlain} data-due={card.status === 'active' && due === 0 ? 'true' : 'false'}>
            {card.status === 'mastered' ? t('cards.mastered') : due === 0 ? t('cards.dueNow') : t('cards.dueIn', { days: String(due) })}
          </span>
        </span>
      </button>
      {open && (
        <div className={css.cardMore}>
          {children ?? (
            <>
              <div><MathText text={card.gloss} /></div>
              {card.userGloss !== undefined && <div>{t('cards.userGloss', { gloss: card.userGloss })}</div>}
              {card.aliases.length > 0 && <div className={css.muted}>{t('cards.aliases', { aliases: card.aliases.join('、') })}</div>}
              {card.contexts.map(context => (
                <div key={context.sentence} className={css.sentence}><Highlight sentence={context.sentence} term={card.term} /></div>
              ))}
              <div className={css.muted}>{history} · {t('cards.reviewStats', { reviews: String(reviews), streak: String(card.mastery.streak) })}</div>
              <div className={css.row}>
                <span className={css.muted}>{t('cards.box', { box: String(card.mastery.box) })}</span>
                <BoxDots box={card.mastery.box} label={t('cards.box', { box: String(card.mastery.box) })} />
              </div>
              <CardActions p={p} projectId={projectId} card={card} />
            </>
          )}
        </div>
      )}
    </article>
  )
}

function sourceHistory(card: LibraryCard, t: ViewProps['p']['t']): string {
  const parts: string[] = []
  for (const type of ['photo', 'chat', 'quiz'] as const) {
    const count = card.sources.filter(source => source.type === type).length
    if (count > 0) parts.push(t(`cards.history.${type}`, { count: String(count) }))
  }
  return parts.length === 0 ? t('cards.history.manual') : parts.join(' · ')
}

function FavoriteButton({ p, projectId, card }: ViewProps & { projectId: string; card: LibraryCard }): ReactNode {
  const { t, actions } = p
  const [busy, setBusy] = useState(false)
  const favorite = card.favorite === true
  const toggle = (): void => {
    if (busy) return
    setBusy(true)
    void outcome(p.editCard(projectId, card.id, { favorite: !favorite })).then(
      () => { actions.refresh(); setBusy(false) },
      () => { setBusy(false) },
    )
  }
  return (
    <button
      type="button"
      className={css.favoriteButton}
      data-favorite={favorite ? 'true' : 'false'}
      disabled={busy}
      aria-label={t(favorite ? 'cards.unfavorite' : 'cards.favorite')}
      aria-pressed={favorite}
      title={t(favorite ? 'cards.unfavorite' : 'cards.favorite')}
      onClick={toggle}
    ><IconStarMedium filled={favorite} /></button>
  )
}

/** Actions shared by the project catalog and expanded station answers. */
export function CardActions({ p, projectId, card }: ViewProps & { projectId: string; card: LibraryCard }): ReactNode {
  const { t, actions } = p
  const [notice, setNotice] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const setStatus = (status: LibraryCard['status']): void => {
    if (busy) return
    setBusy(true)
    void outcome(p.editCard(projectId, card.id, { status })).then(() => { actions.refresh(); setBusy(false) }, (failure: unknown) => { setNotice(String(failure)); setBusy(false) })
  }
  return (
    <>
      <div className={css.cardActionTitle}>{t('cards.actions')}</div>
      <div className={css.cardActionGrid}>
        <button type="button" className={css.secondary} onClick={() => { setNotice(p.primeConversation(t('prime.card', { term: card.term })) ? t('notice.primed') : t('notice.noConversation')) }}>{t('action.askCoach')}</button>
        <button type="button" className={css.secondary} disabled={busy} onClick={() => { setStatus(card.status === 'mastered' ? 'active' : 'mastered') }}>{t(card.status === 'mastered' ? 'cards.restore' : 'cards.markMastered')}</button>
        <button type="button" className={css.danger} disabled={busy} onClick={() => { setStatus('deleted') }}>{t('cards.delete')}</button>
      </div>
      {notice !== undefined && <div className={css.notice}>{notice}</div>}
    </>
  )
}
