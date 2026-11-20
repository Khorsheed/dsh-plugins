import { useEffect, useMemo, useState } from 'react'
import { PanelHeader, PanelRoot, UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { GameTabProps } from './contract.ts'
import type { WorkspaceGame } from '../types.ts'
import { PlayView } from './PlayView.tsx'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './GameTab.module.css'

type WorkspaceProps = GameTabProps & { workspaceApi: Pick<TypertRemoteNamespaceMap['game'], 'workspaceGames' | 'workspaceBundle' | 'workspaceSetParam' | 'sessionGame' | 'sessionBundle'> }
const noop = () => {}
const noOverrides = {}

/** The member view of the Game tab uses the same checked builds and sandbox player. */
export function WorkspacePlay(props: WorkspaceProps) {
  return <WorkspacePlaySession key={props.sessionId} {...props} />
}

function WorkspacePlaySession({ sessionId, workspaceApi, t, useSessionAccess, api, insertDraft, insertRef }: WorkspaceProps) {
  const [notice, setNotice] = useState('')
  const [games, setGames] = useState<WorkspaceGame[] | null>(null)
  const [selection, setSelection] = useState('')
  const [revision, refresh] = useState(0)
  const [failure, setFailure] = useState(false)
  const canTune = useSessionAccess?.(sessionId, 'game/workspaceSetParam') ?? false
  const workspaceAllowed = useSessionAccess?.(sessionId, 'game/workspaceGames') ?? false
  const sessionAllowed = useSessionAccess?.(sessionId, 'game/sessionGame') ?? false
  const boundOnly = sessionAllowed && !workspaceAllowed
  const playApi = useMemo(() => boundOnly ? {
    workspaceBundle: workspaceApi.sessionBundle.bind(workspaceApi),
    workspaceSetParam: workspaceApi.workspaceSetParam.bind(workspaceApi),
  } : workspaceApi, [boundOnly, workspaceApi])
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result = await (boundOnly ? workspaceApi.sessionGame(sessionId) : workspaceApi.workspaceGames(sessionId))
        if (live) {
          setGames(result.ok ? result.value : null)
          setFailure(!result.ok)
        }
      } catch {
        if (live) { setGames(null); setFailure(true) }
      } finally {
        if (live) timer = setTimeout(() => { void read() }, 2000)
      }
    }
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [workspaceApi, sessionId, revision, boundOnly])
  const project = games?.find(row => row.id === selection) ?? games?.[0]
  return <PanelRoot className={css.root}>
    <PanelHeader moreLabel={t('more')} title={project
      ? <select className={css.titleSwitch} aria-label={t('shared.title')} value={project.id} onChange={e => setSelection(e.target.value)}>
        {games?.map(game => <option key={game.id} value={game.id}>{game.title}</option>)}
      </select> : t('shared.title')}
      meta={project?.version != null && <Tag tone="quiet">{t('meta.version', { version: project.version })}</Tag>} />
    {project ? <>
      <UnderlineTabs label={t('tabs.label')} value="play" tabs={[{ id: 'play', label: t('tabs.play') }]} onChange={noop} />
      <PlayView key={project.id + '/' + project.version} api={api} workspaceApi={playApi} canTune={canTune} sessionId={sessionId} t={t}
        project={{ ...project, current: project.version === null ? null : { version: project.version }, candidate: null,
          manifest: { params: project.params }, paramOverrides: noOverrides, hasEntry: project.version !== null, elements: [], lastCheck: null, candidateDiff: null }}
        refresh={() => refresh(n => n + 1)} toast={setNotice}
        insertDraft={text => insertDraft(sessionId, text)} insertRef={ref => insertRef(sessionId, ref)} onOpenElement={noop} onOpenVersions={noop} />
      {notice && <p className={css.metaLine} role="status">{notice}</p>}
    </> : <p className={css.lead} role="status">{t(failure ? 'shared.changed' : !games ? 'loading' : 'shared.empty')}</p>}
  </PanelRoot>
}
