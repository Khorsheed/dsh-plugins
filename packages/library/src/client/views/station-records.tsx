import { useRef, useState, type ReactNode } from 'react'
import type { LibraryCard, LibraryPage, RoadmapNode } from '../../types.ts'
import { IconChevronDownOutlineMedium, IconPlusOutlineMedium } from '../icons.tsx'
import { IconCameraOutlineMedium, IconChatOutlineMedium } from '../icons-local.tsx'
import { CardActions, CardReviewBar, CardRow } from './cards.tsx'
import { MathText } from '../math.tsx'
import { outcome, StateLine, useLoad, value, type ViewProps } from '../ui.tsx'
import css from '../LibraryPane.module.css'

/** The station is the collection. Its questions, review queue and photo material share one scope. */
export function StationRecords({ p, projectId, resourceId, node, onPrime }: ViewProps & {
  projectId: string; resourceId: string; node: RoadmapNode; onPrime: (text: string) => void
}): ReactNode {
  const { t, actions, useStore } = p
  const rev = useStore(s => s.rev)
  const station = { resourceId, nodeId: node.id }
  const scope = { projectId, ...station }
  const [limit, setLimit] = useState(50)
  const [adding, setAdding] = useState(false)
  const [file, setFile] = useState<File>()
  const [focus, setFocus] = useState('')
  const [notice, setNotice] = useState('')
  const [showMaterials, setShowMaterials] = useState(false)
  const [openCard, setOpenCard] = useState<string>()
  const picker = useRef<HTMLInputElement>(null)
  const firstVisit = useRef(Date.now())
  const cards = useLoad(() => value(p.listCards({ ...scope, limit, sort: 'recent', includeMastered: true })), [projectId, resourceId, node.id, limit, rev])
  const due = useLoad(() => value(p.listCards({ ...scope, limit: 0, due: true })), [projectId, resourceId, node.id, rev])
  const pages = useLoad(() => value(p.listPages(projectId, resourceId, node.id)), [projectId, resourceId, node.id, rev])
  const materials = pages.data?.pages ?? []
  const uncertain = materials.reduce((sum, page) => sum + page.marks.filter(mark => mark.uncertain).length, 0)
  const empty = cards.data?.total === 0
  const closeAdd = () => { setAdding(false); setFile(undefined); setFocus('') }
  const sendPhoto = async (): Promise<void> => {
    if (!file) return
    const request = t('prime.photo', { title: node.title, project: projectId, resource: resourceId, node: node.id, focus: focus.trim() || t('cards.photoDefault') })
    const sent = await p.sendPhoto(file, request)
    setNotice(t(sent ? 'node.photoSent' : 'notice.noConversation'))
    if (sent) closeAdd()
  }

  return (
    <section className={css.records}>
      <header className={css.recordsHead}>
        <h3>{t('cards.station')}{cards.data && <small>{t('cards.stationCount', { count: String(cards.data.total) })}</small>}</h3>
        <button type="button" className={empty ? css.primary : css.secondary} aria-expanded={adding} onClick={() => { if (adding) closeAdd(); else { setAdding(true); setNotice('') } }}>
          <IconPlusOutlineMedium size={14} />{t(empty ? 'cards.addFirst' : 'cards.make')}
        </button>
      </header>
      {cards.data !== undefined && due.data !== undefined && cards.data.total > 0 && (
        <CardReviewBar
          p={p}
          total={cards.data.total}
          due={due.data.total}
          onReview={() => { actions.push({ view: 'review', projectId, station }) }}
          onPractice={() => { actions.push({ view: 'practice', projectId, station, filter: 'all' }) }}
        />
      )}
      {adding && (
        <div className={css.addOptions}>
          {!file ? <>
            <button type="button" className={css.addOption} onClick={() => { closeAdd(); onPrime(t('cards.primeStation', { title: node.title, project: projectId, resource: resourceId, node: node.id })) }}>
              <IconChatOutlineMedium />{t('cards.fromChat')}
            </button>
            <button type="button" className={css.addOption} onClick={() => { picker.current?.click() }}>
              <IconCameraOutlineMedium />{t('cards.fromPhoto')}
            </button>
          </> : <>
            <span className={css.materialName}><IconCameraOutlineMedium />{file.name}</span>
            <label className={css.photoFocus}>{t('cards.photoFocus')}
              <input className={css.input} value={focus} placeholder={t('cards.photoExample')} onChange={event => setFocus(event.target.value)} />
            </label>
            <button type="button" className={css.secondary} onClick={sendPhoto}>{t('cards.sendPhoto')}</button>
            <button type="button" className={css.textButton} onClick={() => picker.current?.click()}>{t('cards.changePhoto')}</button>
          </>}
          <input ref={picker} type="file" accept="image/*" aria-label={t('cards.fromPhoto')} hidden onChange={event => {
            const next = event.target.files?.[0]
            if (next) setFile(next)
            event.target.value = ''
          }} />
        </div>
      )}
      {notice && <div role="status" className={css.notice}>{notice}</div>}
      <StateLine loaded={cards} t={t} />
      {due.error && <StateLine loaded={due} t={t} />}
      <div className={css.cardList}>
        {cards.data?.cards.map(card => (
          <CardRow
            key={card.id}
            p={p}
            projectId={projectId}
            card={card}
            showBook={false}
            isNew={Date.parse(card.createdAt) > firstVisit.current}
            open={openCard === card.id}
            onToggle={() => { setOpenCard(openCard === card.id ? undefined : card.id) }}
          >
            <StationAnswer p={p} projectId={projectId} card={card} pages={materials} />
          </CardRow>
        ))}
      </div>
      {cards.data && cards.data.total > cards.data.cards.length && <button type="button" className={css.textButton} onClick={() => setLimit(limit + 50)}>{t('cards.showMore')}</button>}
      {pages.error && <StateLine loaded={pages} t={t} />}
      {materials.length > 0 && <section className={css.materials}>
        <button type="button" className={css.questionToggle} aria-expanded={showMaterials} onClick={() => setShowMaterials(!showMaterials)}>
          <span>{t('cards.materials', { count: String(materials.length) })}{uncertain > 0 && <small>{t('cards.uncertain', { count: String(uncertain) })}</small>}</span>
          <IconChevronDownOutlineMedium />
        </button>
        {showMaterials && materials.map(page => <div key={page.id}>
          <OriginalPhoto p={p} projectId={projectId} pageId={page.id} label={page.label ?? t('node.thisPage')} />
          <PageFixes p={p} page={page} onSend={(text, ok) => {
            void p.bindTarget({ projectId, resourceId })
            setNotice(p.sendMessage(text) ? ok : t('notice.noConversation'))
          }} />
        </div>)}
      </section>}
    </section>
  )
}

function StationAnswer({ p, projectId, card, pages }: ViewProps & { projectId: string; card: LibraryCard; pages: LibraryPage[] }): ReactNode {
  const { t } = p
  const photoIds = new Set(pages.filter(page => page.cardIds.includes(card.id)).map(page => page.id))
  for (const source of card.sources) if (source.type === 'photo' && source.ref) photoIds.add(source.ref)
  for (const context of card.contexts) if (context.pageId) photoIds.add(context.pageId)
  return <div className={css.stationAnswer}>
    <MathText text={card.gloss} />
    {card.userGloss && <div className={css.muted}>{t('cards.userGloss', { gloss: card.userGloss })}</div>}
    {card.contexts.map(context => <div key={context.sentence} className={css.muted}><MathText text={context.sentence} /></div>)}
    {Array.from(photoIds, id => <OriginalPhoto key={id} p={p} projectId={projectId} pageId={id} label={pages.find(page => page.id === id)?.label} />)}
    {photoIds.size === 0 && <small className={css.muted}>{[...new Set(card.sources.map(source =>
      source.type === 'manual' && source.ref && card.flash ? t('cards.fromChat') : source.note ?? t(`source.${source.type}`)))].join(' · ')}</small>}
    <CardActions p={p} card={card} projectId={projectId} />
  </div>
}

function OriginalPhoto({ p, projectId, pageId, label }: ViewProps & { projectId: string; pageId: string; label?: string | undefined }): ReactNode {
  const [open, setOpen] = useState(false)
  return <div>
    <button type="button" className={css.textButton} aria-expanded={open} onClick={() => setOpen(!open)}>
      <IconCameraOutlineMedium />{p.t('cards.original')}{label && ` · ${label}`}
    </button>
    {open && <PhotoImage p={p} projectId={projectId} pageId={pageId} />}
  </div>
}

function PhotoImage({ p, projectId, pageId }: ViewProps & { projectId: string; pageId: string }): ReactNode {
  const photo = useLoad(() => outcome(p.readPagePhoto(projectId, pageId)), [projectId, pageId])
  return <><StateLine loaded={photo} t={p.t} />{photo.data && <img className={css.pageImage} src={`data:${photo.data.mediaType};base64,${photo.data.data}`} alt={p.t('cards.original')} />}</>
}


/**
 * One page's corrections: the marks the coach was unsure of (tap to keep
 * one) and a word it missed (type it). Both go out as the learner's own
 * message, so the chat shows what was asked and the coach cards it in context.
 */
function PageFixes({ p, page, onSend }: { p: ViewProps['p']; page: LibraryPage; onSend: (text: string, ok: string) => void }): ReactNode {
  const { t } = p
  const [adding, setAdding] = useState(false)
  const [word, setWord] = useState('')
  const label = page.label ?? t('node.thisPage')
  const uncertain = page.marks.filter(mark => mark.uncertain === true)
  return (
    <section className={css.fixes}>
      <div className={css.fixesHead}>
        <span className={css.muted}>{label}</span>
        {!adding && <button type="button" className={css.textButton} onClick={() => { setAdding(true) }}>{t('node.addMissed')}</button>}
      </div>
      {uncertain.length > 0 && (
        <div className={css.chips}>
          <span className={css.muted}>{t('node.uncertain')}</span>
          {uncertain.map(mark => (
            <button
              key={mark.text}
              type="button"
              className={css.chipButton}
              onClick={() => { onSend(t('prime.keepMark', { page: label, word: mark.text }), t('node.fixSent')) }}
            >{mark.text}</button>
          ))}
        </div>
      )}
      {adding && (
        <form
          className={css.row}
          onSubmit={event => {
            event.preventDefault()
            if (word.trim() === '') return
            onSend(t('prime.addMissed', { page: label, word: word.trim() }), t('node.fixSent'))
            setWord('')
            setAdding(false)
          }}
        >
          <input className={css.input} autoFocus value={word} placeholder={t('node.addMissedPlaceholder')} onChange={event => { setWord(event.target.value) }} />
          <button type="submit" className={css.secondary} disabled={word.trim() === ''}>{t('node.send')}</button>
        </form>
      )}
    </section>
  )
}
