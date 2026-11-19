import { useEffect, useState } from 'react'
import { PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { GameTabProps } from './contract.ts'
import type { PlayBundle, WorkspaceGame } from '../types.ts'
import { PlayFrame } from './PlayFrame.tsx'
import css from './GameTab.module.css'

type WorkspaceProps = GameTabProps & { workspaceApi: Pick<TypertRemoteNamespaceMap['game'], 'workspaceGames' | 'workspaceBundle' | 'workspaceSetParam'> }
const noop = () => {}

/** The member view of the Game tab uses the same checked builds and sandbox player. */
export function WorkspacePlay(props: WorkspaceProps) {
  return <WorkspacePlaySession key={props.sessionId} {...props} />
}

function WorkspacePlaySession({ sessionId, workspaceApi, t, useSessionAccess }: WorkspaceProps) {
  const [games, setGames] = useState<WorkspaceGame[] | null>(null)
  const [selection, setSelection] = useState('')
  const [revision, refresh] = useState(0)
  const [failure, setFailure] = useState(false)
  const canTune = useSessionAccess?.(sessionId, 'game/workspaceSetParam') ?? false
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result = await workspaceApi.workspaceGames(sessionId)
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
  }, [workspaceApi, sessionId, revision])
  const project = games?.find(row => row.id === selection) ?? games?.[0]
  return <PanelRoot className={css.root}><section className={css.sharedPlay}>
    <h3>{t('shared.title')}</h3>
    {failure ? <p role="alert">{t('shared.changed')}</p> : !games ? <p>{t('loading')}</p> : !project ? <p>{t('shared.empty')}</p> : <>
      <select aria-label={t('shared.title')} value={project.id} onChange={e => setSelection(e.target.value)}>
        {games.map(game => <option key={game.id} value={game.id}>{game.title}</option>)}
      </select>
      <GamePlayer key={JSON.stringify([project.id, project.version])} project={project} canTune={canTune}
        sessionId={sessionId} workspaceApi={workspaceApi} t={t} refresh={() => refresh(n => n + 1)} />
    </>}
  </section></PanelRoot>
}

function GamePlayer({ project, canTune, sessionId, workspaceApi, t, refresh }: Pick<WorkspaceProps, 'sessionId' | 'workspaceApi' | 't'> &
  { project: WorkspaceGame; canTune: boolean; refresh(): void }) {
  const [bundle, setBundle] = useState<PlayBundle | null>(null)
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const act = async (operation: () => Promise<boolean>) => {
    setBusy(true)
    try { setFailed(!await operation()) } catch { setFailed(true) }
    finally { setBusy(false); refresh() }
  }
  return <>
    {project.version === null ? <p>{t('shared.unpublished')}</p> : <button disabled={busy} onClick={() => {
      if (bundle) { setBundle(null); return }
      void act(async () => {
        const result = await workspaceApi.workspaceBundle(sessionId, { projectId: project.id })
        if (!result.ok || !result.value.ok || result.value.bundle.version !== project.version) return false
        setBundle(result.value.bundle)
        return true
      })
    }}>{t(bundle ? 'shared.stop' : 'shared.play')}</button>}
    {bundle && <div className={css.screen}><PlayFrame projectId={project.id} version={bundle.version} files={bundle.files} run={0}
      params={Object.fromEntries(project.params.map(p => [p.key, p.value]))} picking={false} onPicked={noop}
      hoverLabel={() => ''} highlight={null} onErrors={noop} onReport={noop} label={project.title} /></div>}
    {project.params.map(param => <label key={param.key}>{param.label} <output>{param.value}{param.unit}</output>
      <input type="range" aria-label={param.label} min={param.min} max={param.max} step={param.step} value={param.value} disabled={!canTune || busy}
        onChange={e => { const value = Number(e.target.value); void act(async () => {
          const result = await workspaceApi.workspaceSetParam(sessionId, { projectId: project.id, key: param.key, value, expected: param.value })
          return result.ok && result.value.ok
        }) }} />
    </label>)}
    {failed && <p role="alert">{t('shared.changed')}</p>}
  </>
}
