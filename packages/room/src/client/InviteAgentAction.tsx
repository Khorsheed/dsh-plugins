/**
 * The session-header「邀请 agent」action (the `conversation.session.header.actions`
 * list slot, every session): one quiet chip that opens the invite dialog.
 * Inviting into a plain session PROMOTES it into a room host-side
 * (ensureRoom); the dialog and its submit path are the same ones the members
 * tab uses.
 * @module @khorsheed/dsh-room/client/InviteAgentAction
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { RoomProviderList } from '../types.ts'
import { InviteDialog, inviteRequest, type InviteDialogSubmit } from './InviteDialog.tsx'
import type { InviteAgentActionProps, RoomInviteInjected } from './slots.ts'
import css from './InviteAgentAction.module.css'

/** The same invite form serves the room header and optional client shortcuts. */
export function RoomInviteDialog({ face, sessionId, onClose, t }: {
  face: RoomInviteInjected
  sessionId: InviteAgentActionProps['sessionId']
  onClose: () => void
  t: InviteAgentActionProps['t']
}): ReactNode {
  const { roomCwd, invite, listProviders, listNames, browseDirectory, listDirectory, workspaceList, modelSurface, renderHarnessModelPicker } = face
  const [providers, setProviders] = useState<RoomProviderList>()
  useEffect(() => {
    let active = true
    void listProviders(sessionId).then(value => { if (active) setProviders(value) }).catch(() => {})
    return () => { active = false }
  }, [listProviders, sessionId])

  return <InviteDialog
    mode="invite"
    machines={providers?.machines}
    machineChoices={providers?.machineChoices}
    loadMachine={async id => (await listProviders(sessionId, id))?.machines?.find(m => m.id === id)}
    providers={providers?.providers}
    presets={providers?.presets}
    sessionPreset={providers?.sessionPreset}
    localAgentAvailable={providers?.localAgentAvailable ?? true}
    inheritedCwd={roomCwd}
    existingNames={listNames()}
    browseDirectory={browseDirectory}
    listDirectory={listDirectory}
    workspaceList={workspaceList}
    modelSurface={modelSurface}
    renderHarnessModelPicker={renderHarnessModelPicker}
    onSubmit={(values: InviteDialogSubmit) => invite(inviteRequest(values))}
    onClose={onClose}
    t={t}
  />
}

/** The host header action and its form. An open form survives a visibility update. */
export function InviteAgentAction(props: InviteAgentActionProps): ReactNode {
  const { roomChrome, sessionId, t } = props
  const [open, setOpen] = useState(false)
  const show = useSyncExternalStore(listener => roomChrome.subscribe(listener), () => roomChrome.show(sessionId))
  return <>
    {show && <button type="button" className={css.trigger} aria-label={t('action.inviteAgent')} onClick={() => { setOpen(true) }}>
      {t('action.inviteAgent')}
    </button>}
    {open && <RoomInviteDialog key={sessionId} face={props} sessionId={sessionId} onClose={() => { setOpen(false) }} t={t} />}
  </>
}
