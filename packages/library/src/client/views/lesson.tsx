/**
 * A station's 讲义 as its own page (proposal library-lesson-page): pushed from
 * the station's guide (打开讲义) or opened by itself once the coach has written
 * them after 开始学习. The markdown splits at its `##` headings — one
 * section per knowledge point — so the contents can jump between them and
 * show each point's mastery. A compact dropdown replaces the permanent tree;
 * the reading column stays capped and the active section follows.
 * Also the station guide's lesson card (LessonCard).
 *
 * @module @khorsheed/dsh-library/client/views/lesson
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MarkdownText, Menu, type MarkdownLabels, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import { PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { IconChevronDownOutlineMedium } from '../icons.tsx'
import type { LibraryPointMastery } from '../../mastery.ts'
import { stationMastery } from '../../mastery.ts'
import type { LibraryResource, RoadmapNode } from '../../types.ts'
import { outcome, StateLine, useLoad, value, when, type ViewProps } from '../ui.tsx'
import css from '../LibraryPane.module.css'


/** One `##` section of the 讲义; the text before the first heading is the opening. */
interface LessonSection {
  readonly id: string
  readonly title: string | undefined
  readonly body: string
}

/** Split the markdown at its `##` headings (deeper headings stay inside their section). */
export function lessonSections(text: string): LessonSection[] {
  const sections: LessonSection[] = []
  let title: string | undefined
  let lines: string[] = []
  const flush = (): void => {
    const body = lines.join('\n').trim()
    if (title !== undefined || body !== '') sections.push({ id: `s${sections.length}`, title, body })
  }
  for (const line of text.replace(/^#\s+.*\n/, '').split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading === null) { lines.push(line); continue }
    flush()
    title = heading[1]!.replace(/[*_`]/g, '')
    lines = []
  }
  flush()
  return sections
}

/** The point a section heading names, by its title. */
function pointOf(title: string | undefined, points: readonly LibraryPointMastery[]): LibraryPointMastery | undefined {
  if (title === undefined) return undefined
  const squash = (value: string): string => value.replace(/\s/g, '').toLowerCase()
  return points.find(point => squash(title).includes(squash(point.title)))
}

/** The station's points with their mastery, for the dots (empty while loading). */
function useStationPoints(p: ViewProps['p'], projectId: string, resourceId: string, node: RoadmapNode | undefined): readonly LibraryPointMastery[] {
  const rev = p.useStore(s => s.rev)
  const assessments = useLoad(() => value(p.listAssessments(projectId)), [projectId, rev])
  const attempts = useLoad(() => value(p.listAttempts(projectId)), [projectId, rev])
  if (node === undefined) return []
  return stationMastery(node, assessments.data?.assessments ?? [], attempts.data?.attempts ?? [], resourceId).points
}

/** The 讲义 page. */
export function LessonView({ p, projectId, resourceId, nodeId }: ViewProps & { projectId: string; resourceId: string; nodeId: string }): ReactNode {
  const { t, actions, useStore } = p
  const rev = useStore(s => s.rev)
  const loaded = useLoad(async () => {
    const [detail, roadmaps] = await Promise.all([outcome(p.getProject(projectId)), value(p.getRoadmap(projectId, resourceId))])
    return { resource: detail.resources.find(candidate => candidate.id === resourceId), node: roadmaps.roadmap?.nodes.find(candidate => candidate.id === nodeId) }
  }, [projectId, resourceId, nodeId, rev])
  const node = loaded.data?.node
  const points = useStationPoints(p, projectId, resourceId, node)
  const sections = useMemo(() => lessonSections(node?.notes?.text ?? ''), [node?.notes?.text])
  const [active, setActive] = useState<string | undefined>()
  const [tocOpen, setTocOpen] = useState(false)
  const [notice, setNotice] = useState<string | undefined>()
  const refs = useRef(new Map<string, HTMLElement>())
  const markdownLabels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel: t('markdown.copy'), copiedLabel: t('markdown.copied') },
    footnotes: t('markdown.footnotes'),
  }), [t])
  const currentId = sections.some(section => section.id === active) ? active : sections[0]?.id
  const currentIndex = Math.max(0, sections.findIndex(section => section.id === currentId))
  const currentSection = sections[currentIndex]
  const currentTitle = currentSection?.title ?? (currentIndex === 0 ? t('lesson.opening') : '')
  const tocItems: MenuEntry[] = sections.map((section, index) => {
    const point = pointOf(section.title, points)
    return {
      id: section.id,
      label: <span className={css.lessonTocMenuItem}><i className={css.lessonDot} data-state={point?.state ?? 'none'} aria-hidden="true" /><span>{section.title ?? (index === 0 ? t('lesson.opening') : '')}</span></span>,
    }
  })
  useEffect(() => {
    if (sections.length === 0 || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      const first = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (first !== undefined) setActive((first.target as HTMLElement).dataset.lessonSection)
    }, { rootMargin: '-12px 0px -65% 0px', threshold: 0 })
    for (const element of refs.current.values()) observer.observe(element)
    return () => { observer.disconnect() }
  }, [sections])
  const jump = (id: string): void => {
    setActive(id)
    refs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const ask = (): void => {
    if (node === undefined) return
    void p.bindTarget({ projectId, resourceId })
    setNotice(p.primeConversation(t('prime.lessonAsk', { node: node.title })) ? t('lesson.asked') : t('notice.noConversation'))
  }
  const titled = sections.filter(section => section.title !== undefined)
  return (
    <>
      <PanelHeader
        title={node === undefined ? t('lesson.title') : t('lesson.titleOf', { node: node.title })}
        meta={loaded.data?.resource?.title}
        onBack={() => { actions.pop() }}
        backLabel={t('action.back')}
        moreLabel={t('action.more')}
      />
      <div className={css.body}>
        <StateLine loaded={loaded} t={t} />
        {node !== undefined && node.notes === undefined && <div className={css.muted}>{t('lesson.none')}</div>}
        {node?.notes !== undefined && (
          <div className={css.lesson}>
            <article className={css.lessonBody}>
              <div className={css.lessonTools}>
                <nav className={css.lessonToc} aria-label={t('lesson.contents')}>
                  <Menu
                    open={tocOpen}
                    portal
                    dense
                    minWidthFromAnchor
                    items={tocItems}
                    selectedId={currentId}
                    onSelect={id => { setTocOpen(false); jump(id) }}
                    onClose={() => { setTocOpen(false) }}
                    listClassName={css.lessonTocMenu}
                    anchor={(
                      <button
                        type="button"
                        className={css.lessonTocToggle}
                        aria-label={t('lesson.contents')}
                        aria-haspopup="menu"
                        aria-expanded={tocOpen}
                        title={currentTitle}
                        onClick={() => { setTocOpen(open => !open) }}
                      >
                        <span className={css.lessonTocCurrent}>{currentIndex + 1}/{sections.length} · {currentTitle}</span>
                        <IconChevronDownOutlineMedium size={13} />
                      </button>
                    )}
                  />
                </nav>
                <div className={css.muted}>{t('lesson.meta', { at: when(node.notes.updatedAt, t), count: String(titled.length) })}{node.notes.revisions > 1 ? ` · ${t('lesson.revised', { n: String(node.notes.revisions - 1) })}` : ''}</div>
              </div>
              {sections.map(section => (
                <section key={section.id} ref={element => { if (element === null) refs.current.delete(section.id); else refs.current.set(section.id, element) }} className={css.lessonSection} data-lesson-section={section.id}>
                  {section.title !== undefined && <h2 className={css.lessonHeading}>{section.title}</h2>}
                  <MarkdownText text={section.body} labels={markdownLabels} />
                </section>
              ))}
              <section className={css.stepBox}>
                <span className={css.stepText}>
                  <strong>{t('lesson.doneTitle')}</strong>
                  <span className={css.muted}>{t('lesson.doneHint', { count: String(points.length) })}</span>
                </span>
                <div className={css.askActions}>
                  <button type="button" className={css.ghost} onClick={ask}>{t('lesson.ask')}</button>
                  <button type="button" className={css.primary} onClick={() => { actions.replace({ view: 'node', projectId, resourceId, nodeId, tab: 'quiz' }) }}>{t('lesson.toQuiz')}</button>
                </div>
              </section>
              {notice !== undefined && <div className={css.notice}>{notice}</div>}
            </article>
          </div>
        )}
      </div>
    </>
  )
}

/**
 * The station guide's lesson card: learning and the chapter quiz are its two
 * main paths. Starting an unprepared lesson drafts the coach request; a ready
 * lesson opens in place. Quiz entry reuses the station's existing gate tab.
 */
export function LessonCard({ p, projectId, resourceId, node, resource }: {
  p: ViewProps['p']; projectId: string; resourceId: string; node: RoadmapNode; resource: LibraryResource | undefined
}): ReactNode {
  const { t, actions } = p
  const points = useStationPoints(p, projectId, resourceId, node)
  const [failed, setFailed] = useState(false)
  const notes = node.notes
  const start = (): void => {
    void p.bindTarget({ projectId, resourceId })
    const text = t(resource?.origin === 'authored' ? 'prime.lessonStart' : 'prime.lessonStartBook', {
      book: resource?.title ?? '',
      node: node.title,
      points: (node.points ?? []).map(point => point.title).join('、'),
    })
    setFailed(!p.primeConversation(text))
  }
  const quiz = (): void => { actions.replace({ view: 'node', projectId, resourceId, nodeId: node.id, tab: 'quiz' }) }
  return (
    <section className={css.stepBox} data-lesson="true">
      {notes === undefined ? (
        <>
          <span className={css.stepText}>
            <strong>{t('lesson.notReady')}</strong>
            <span className={css.muted}>{t('lesson.notReadyHint')}</span>
          </span>
          <div className={css.askActions}>
            <button type="button" className={css.secondary} onClick={quiz}>{t(node.gate === 'acceptance' ? 'node.acceptDirect' : 'node.quizDirect')}</button>
            <button type="button" className={css.primary} onClick={start}>{t('lesson.start')}</button>
          </div>
        </>
      ) : (
        <>
          <span className={css.stepText}>
            <strong>{t('lesson.ready', { count: String((node.points ?? []).length) })}</strong>
            <span className={css.muted}>{t('lesson.meta', { at: when(notes.updatedAt, t), count: String(lessonSections(notes.text).filter(section => section.title !== undefined).length) })}</span>
            {points.length > 0 && (
              <span className={css.lessonPoints}>
                {points.map(point => <span key={point.id}><i className={css.lessonDot} data-state={point.state} aria-hidden="true" />{point.title}</span>)}
              </span>
            )}
          </span>
          <div className={css.askActions}>
            <button type="button" className={css.secondary} onClick={quiz}>{t(node.gate === 'acceptance' ? 'node.acceptDirect' : 'node.quizDirect')}</button>
            <button type="button" className={css.primary} onClick={() => { actions.push({ view: 'lesson', projectId, resourceId, nodeId: node.id }) }}>{t('lesson.open')}</button>
          </div>
        </>
      )}
      {failed && <span className={css.muted}>{t('notice.noConversation')}</span>}
    </section>
  )
}
