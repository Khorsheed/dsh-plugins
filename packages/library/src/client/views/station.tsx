/**
 * One station of a textbook's path: 学习 (with the lesson card: 开始学习 /
 * 打开讲义 / 直接考试 — the 讲义 are their own page, views/lesson.tsx) / 我的记录 (the
 * photographed pages) / 章节考 (views/station-quiz.tsx).
 *
 * @module @khorsheed/dsh-library/client/views/station
 */
import { useState, type ReactNode } from 'react'
import { PanelHeader, UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { acceptanceLines, type LibraryResource, type RoadmapNode } from '../../types.ts'
import { CoverChips, coverLabel, type CoverContext } from '../covers.tsx'
import type { LibraryNodeTab } from '../store.ts'
import { IconSparkleMedium } from '../icons.tsx'
import { StationRecords } from './station-records.tsx'
import { outcome, StateLine, useLoad, value, type ViewProps } from '../ui.tsx'
import css from '../LibraryPane.module.css'

/** The zigzag column (0..2) a node at `index` sits in. */
import { AcceptanceTab, QuizTab } from './station-quiz.tsx'
import { rowsOf } from './book.tsx'
import { LessonCard } from './lesson.tsx'

/** One node: guide (with the lesson card), photographed pages, and the gate tab 章节考 — on every kind of station. */
export function NodeView({ p, projectId, resourceId, nodeId, tab }: ViewProps & { projectId: string; resourceId: string; nodeId: string; tab: LibraryNodeTab }): ReactNode {
  const { t, actions, useStore } = p
  const rev = useStore(s => s.rev)
  const loaded = useLoad(async () => {
    const [detail, roadmaps] = await Promise.all([outcome(p.getProject(projectId)), value(p.getRoadmap(projectId, resourceId))])
    const resource = detail.resources.find(candidate => candidate.id === resourceId)
    const node = roadmaps.roadmap?.nodes.find(candidate => candidate.id === nodeId)
    return { resource, resources: detail.resources, project: detail.project, node, passRatio: roadmaps.roadmap?.passRatio ?? 0.8 }
  }, [projectId, resourceId, nodeId, rev])
  const [notice, setNotice] = useState<string | undefined>()
  const node = loaded.data?.node
  const resource = loaded.data?.resource

  const prime = (text: string): void => {
    void p.bindTarget({ projectId, resourceId })
    setNotice(p.primeConversation(text) ? t('notice.primed') : t('notice.noConversation'))
  }

  const tabs: { id: LibraryNodeTab; label: string }[] = [
    { id: 'guide', label: t('node.guide') },
    { id: 'quiz', label: t('node.quiz') },
    { id: 'pages', label: t('node.pages') },
  ]
  const activeTab = tabs.some(candidate => candidate.id === tab) ? tab : 'guide'
  const coverContext: CoverContext = { resources: loaded.data?.resources ?? [] }

  return (
    <>
      <PanelHeader
        title={node?.title ?? ''}
        meta={resource?.title ?? loaded.data?.project.name}
        onBack={() => { actions.pop() }}
        backLabel={t('action.back')}
        actions={node === undefined ? [] : [
          { id: 'ask', label: t('action.askCoach'), icon: <IconSparkleMedium />, onSelect: () => { prime(t('prime.node', { book: resource?.title ?? '', node: node.title })) } },
        ]}
        moreLabel={t('action.more')}
      />
      {node !== undefined && (
        <div className={css.coversRow}>
          <CoverChips covers={node.covers} context={coverContext} t={t} />
        </div>
      )}
      <UnderlineTabs
        label={t('node.tabs')}
        tabs={tabs}
        value={activeTab}
        onChange={next => { actions.replace({ view: 'node', projectId, resourceId, nodeId, tab: next }) }}
      />
      <div className={css.body}>
        <StateLine loaded={loaded} t={t} />
        {notice !== undefined && <div className={css.notice}>{notice}</div>}
        {node !== undefined && activeTab === 'guide' && (
          <GuideTab p={p} projectId={projectId} resourceId={resourceId} node={node} resource={resource} coverContext={coverContext} />
        )}
        {node !== undefined && activeTab === 'pages' && (
          <StationRecords key={JSON.stringify([projectId, resourceId, node.id])} p={p} projectId={projectId} resourceId={resourceId} node={node} onPrime={prime} />
        )}
        {node !== undefined && activeTab === 'quiz' && node.gate === 'acceptance' && (
          <AcceptanceTab p={p} projectId={projectId} node={node} passRatio={loaded.data?.passRatio ?? 0.8} onPrime={() => { prime(t('prime.accept', { node: node.title, nodeId: node.id, criteria: acceptanceLines(node).map(line => `- ${line.id}: ${line.line}`).join('\n') })) }} />
        )}
        {node !== undefined && activeTab === 'quiz' && node.gate !== 'acceptance' && (
          <QuizTab
            p={p}
            projectId={projectId}
            resourceId={resourceId}
            node={node}
            passRatio={loaded.data?.passRatio ?? 0.8}
            onPrime={(focus, context) => {
              const base = t(`prime.quiz.${focus}`, { book: resource?.title ?? '', node: node.title })
              const weak = context?.weak ?? []
              const points = context?.points ?? []
              const kinds = context?.kinds ?? []
              prime(base
                + (weak.length > 0 ? t('prime.quiz.weakSuffix', { terms: weak.join('、') }) : '')
                + (points.length > 0 ? t('prime.quiz.pointsSuffix', { points: points.join('、') }) : '')
                + (kinds.length > 0 ? t('prime.quiz.kindsSuffix', { kinds: kinds.map(kind => t(`kind.${kind}`)).join('、') }) : '')
                + (context?.count !== undefined ? t('prime.quiz.countSuffix', { count: String(context.count) }) : ''))
            }}
            onReplace={prompts => { prime(t('prime.quiz.replace', { node: node.title, list: prompts.map(prompt => `- ${prompt}`).join('\n') })) }}
          />
        )}
      </div>
    </>
  )
}

function GuideTab({ p, projectId, resourceId, node, resource, coverContext }: {
  p: ViewProps['p']; projectId: string; resourceId: string | undefined; node: RoadmapNode; resource: LibraryResource | undefined; coverContext: CoverContext
}): ReactNode {
  const { t, actions } = p
  const rows = resource === undefined ? [] : rowsOf(node, resource)
  const [error, setError] = useState<string | undefined>()
  const [marking, setMarking] = useState(false)
  return (
    <>
      {node.state === 'locked' && <div className={css.notice}>{t('node.locked')}</div>}
      {resourceId !== undefined && <LessonCard p={p} projectId={projectId} resourceId={resourceId} node={node} resource={resource} />}
      {node.goals.length > 0 && (
        <section className={css.section}>
          <h3 className={css.sectionTitle}>{t('node.goals')}</h3>
          <ul className={css.goals}>{node.goals.map(goal => <li key={goal}>{goal}</li>)}</ul>
        </section>
      )}
      {rows.length > 0 && (
        <section className={css.section}>
          <h3 className={css.sectionTitle}>{t('node.covers')}</h3>
          <ul className={css.goals}>{rows.map(row => <li key={row}>{row}</li>)}</ul>
        </section>
      )}
      {resource === undefined && node.covers.length > 0 && (
        <section className={css.section}>
          <h3 className={css.sectionTitle}>{t('node.covers')}</h3>
          <ul className={css.goals}>{node.covers.map((cover, at) => <li key={at}>{coverLabel(cover, coverContext, t)}</li>)}</ul>
        </section>
      )}
      <div className={css.actions}>
        {node.gate === 'read' && node.state === 'current' && (
          <button
            type="button"
            className={css.primary}
            disabled={marking}
            onClick={() => {
              setMarking(true)
              void outcome(p.markNodeRead(projectId, resourceId, node.id)).then(() => { actions.pop() }, (failure: unknown) => { setError(String(failure)); setMarking(false) })
            }}
          >{t('node.markRead')}</button>
        )}
      </div>
      {error !== undefined && <div className={css.error}>{error}</div>}
    </>
  )
}
