import type { ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { CardCategoryId, CardContent } from '../../types.ts'
import type {} from '../locales.ts'
import { IconPlusOutlineMedium } from '../icons.tsx'
import css from './board.module.css'

/** What the board needs to host the new-card slot; absent on a read-only board. */
export interface NewCardSlot {
  readonly onStart: (kind: CardCategoryId, contentKind: CardContent['kind']) => void
}

export function NewCardButtons({ t, slot, defaultKind }: {
  readonly t: TranslateNS<'canvas'>
  readonly slot: NewCardSlot
  readonly defaultKind: CardCategoryId
}): ReactNode {
  return (
    <span className={css.newCardButtons}>
      <button type="button" onClick={() => { slot.onStart(defaultKind, 'text') }}><IconPlusOutlineMedium size={13} />{t('board.newTextCard')}</button>
      <button type="button" onClick={() => { slot.onStart(defaultKind, 'handwriting') }}><IconPlusOutlineMedium size={13} />{t('board.newHandwritingCard')}</button>
    </span>
  )
}

/** The ＋ tile. */
export function DraftTile({ t, slot, labels, defaultKind, empty }: {
  readonly t: TranslateNS<'canvas'>
  readonly slot: NewCardSlot
  readonly labels: ReadonlyMap<string, string>
  readonly defaultKind: CardCategoryId
  readonly empty: boolean
}): ReactNode {
  const kind = labels.get(defaultKind) ?? defaultKind
  return (
    <div className={css.newTile} data-empty={empty || undefined}>
      <span className={css.newTileLabel}>{t('board.newCardOf', { kind })}</span>
      {empty && <span className={css.newTileHint}>{t('board.empty')}</span>}
      {empty && <span className={css.newTileHint}>{t('board.emptyHint')}</span>}
      <span className={css.newTileActions}>
        <button type="button" onClick={() => { slot.onStart(defaultKind, 'text') }}><IconPlusOutlineMedium size={14} />{t('board.newTextCard')}</button>
        <button type="button" onClick={() => { slot.onStart(defaultKind, 'handwriting') }}><IconPlusOutlineMedium size={14} />{t('board.newHandwritingCard')}</button>
      </span>
    </div>
  )
}
