import { useEffect, useState } from 'react'
import { PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { isBoardCardKind, type SharedCanvas } from '../../types.ts'
import type { CanvasRemote, CanvasTabProps } from '../contract.ts'
import css from './SharedBoardTab.module.css'

type Props = CanvasTabProps & { sharedApi?: CanvasRemote | undefined }

export function SharedBoardTab(props: Props) {
  return <SessionBoard key={props.sessionId} {...props} />
}

function SessionBoard({ sessionId, sharedApi, t, useSessionAccess }: Props) {
  const [board, setBoard] = useState<SharedCanvas | null>()
  const [failed, setFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const canEdit = useSessionAccess?.(sessionId, 'canvas/editSharedCard') ?? false
  useEffect(() => {
    if (!sharedApi || !sessionId) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result = await sharedApi!.sharedBoard(sessionId)
        if (live) { setFailed(!result.ok); setBoard(result.ok ? result.value : null) }
      } catch {
        if (live) { setFailed(true); setBoard(null) }
      } finally {
        if (live) timer = setTimeout(() => { void read() }, 1500)
      }
    }
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [sessionId, sharedApi, revision])
  return <PanelRoot className={css.panel}><section className={css.board} aria-live="off" data-shared-canvas>
    {board ? <>
      <header><h2>{board.title}</h2><span>{t(canEdit ? 'shared.editor' : 'shared.viewer')}</span></header>
      {!board.cards.length && <p>{t('shared.empty')}</p>}
      {board.cards.map(card => <Card key={board.id + '/' + card.id} card={card} t={t} canEdit={canEdit} save={async (text, expectedText) => {
        const result = await sharedApi!.editSharedCard(sessionId, { canvasId: board.id, cardId: card.id, expectedText, text })
        refresh(n => n + 1)
        return result.ok && result.value
      }} />)}
    </> : <p role="status">{t(failed || !sharedApi || !sessionId ? 'shared.denied' : board === null ? 'shared.unbound' : 'shared.loading')}</p>}
  </section></PanelRoot>
}

function Card({ card, t, canEdit, save }: {
  card: SharedCanvas['cards'][number]; t: Props['t']; canEdit: boolean
  save(text: string, expected: string): Promise<boolean>
}) {
  const [draft, setDraft] = useState<{ text: string; original: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const label = card.category || (isBoardCardKind(card.kind) ? t(`kind.${card.kind}`) : card.kind)
  return <article className={css.card}>
    <div className={css.toolbar}><strong>{label}</strong>
      {canEdit && !draft && <button onClick={() => { setFailed(false); setDraft({ original: card.text, text: card.text }) }}>{t('shared.edit')}</button>}
    </div>
    <p>{card.text}</p>
    {canEdit && draft && <form onSubmit={async e => {
      e.preventDefault(); if (busy) return
      setBusy(true)
      try {
        const ok = await save(draft.text, draft.original)
        setFailed(!ok)
        if (ok) setDraft(null)
      } catch { setFailed(true) } finally { setBusy(false) }
    }}>
      <textarea autoFocus aria-label={t('shared.edit')} value={draft.text} disabled={busy} onChange={e => setDraft({ ...draft, text: e.target.value })} />
      <div className={css.buttons}><button type="button" disabled={busy} onClick={() => { setDraft(null); setFailed(false) }}>{t('shared.cancel')}</button>
        <button type="submit" disabled={busy || !draft.text.trim() || draft.text === draft.original}>{t('shared.save')}</button></div>
    </form>}
    {failed && <p role="alert">{t('shared.stale')}</p>}
  </article>
}
