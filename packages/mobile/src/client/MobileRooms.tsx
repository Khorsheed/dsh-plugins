import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { NavigationCapabilities } from './navigation.ts'
import { mainSessionId } from './navigation.ts'
import { MobileRooms } from './rooms.ts'
import { MobileIcon } from './MobileIcon.tsx'
import { openRoomInvite, openRoomMemberSettings, roomInviteButton } from './roomActions.ts'

export const openMobileMembers = (sessionId: string, invite = false) => window.dispatchEvent(new CustomEvent('dsh-mobile-members', { detail: { sessionId, invite } }))
type Props = PropsLocale<'mobile'> & { rooms: MobileRooms; navigation: NavigationCapabilities; prepareNavigation: () => void }
/** A read-only roster shortcut. All mutations open the installed Room UI. */
export function MobileRoomNavigation({ rooms, navigation, prepareNavigation, t }: Props) {
  const feed = navigation.sessions.list
  const current = useSyncExternalStore(useCallback(fn => feed.subscribe(fn), [feed]), useCallback(() => mainSessionId(feed.getSnapshot()), [feed]))
  useSyncExternalStore(rooms.subscribe, rooms.getSnapshot)
  const room = current ? rooms.get(current) : undefined
  const [open, setOpen] = useState(false), [error, setError] = useState(false)
  const [editor, setEditor] = useState<{ sessionId: string; node: ReactNode }>()
  const dialog = useRef<HTMLDialogElement>(null), epoch = useRef(0)
  const membersUi = rooms.membersUi
  const roomState = room === null ? 'ordinary' : room === undefined ? 'unknown' : 'room'
  useLayoutEffect(() => { setEditor(undefined) }, [current, membersUi])
  useEffect(() => {
    epoch.current++; setOpen(false); setError(false)
    if (!current) return
    let poll: number | undefined, retry: number | undefined
    let reading = false, disposed = false, failures = 0
    const refresh = async (force = false) => {
      if (document.hidden || reading || disposed) return
      reading = true
      const state = await rooms.refresh(current, force)
      reading = false
      if (disposed || state !== undefined || roomState !== 'unknown' || document.hidden) return
      const delay = Math.min(30_000, 7_000 * 2 ** failures++)
      retry = window.setTimeout(() => { retry = undefined; void refresh() }, delay)
    }
    const resume = () => {
      if (document.hidden) return
      if (retry !== undefined) { window.clearTimeout(retry); retry = undefined }
      failures = 0
      void refresh()
    }
    void refresh()
    if (roomState === 'room') poll = window.setInterval(() => { void refresh(true) }, 7000)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('dsh-mobile-foreground', resume)
    return () => {
      disposed = true; epoch.current++
      if (poll !== undefined) window.clearInterval(poll)
      if (retry !== undefined) window.clearTimeout(retry)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('dsh-mobile-foreground', resume)
    }
  }, [rooms, current, roomState])
  const close = () => { dialog.current?.close(); setOpen(false) }
  const canInvite = current !== undefined && (membersUi?.canInvite?.(current) ?? !!roomInviteButton(document))
  const invite = useCallback(() => {
    if (!current) return
    const ui = rooms.membersUi
    if (ui?.invite) {
      const node = ui.invite(current, () => {
        setEditor(undefined)
        void rooms.refresh(current, true)
      })
      if (node != null) {
        dialog.current?.close()
        setOpen(false)
        setEditor({ sessionId: current, node })
        return
      }
    } else if (openRoomInvite(document)) {
      dialog.current?.close()
      setOpen(false)
      return
    }
    setError(true)
    setOpen(true)
  }, [current, rooms])
  useEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string; invite: boolean }>).detail
      if (!current || detail.sessionId !== current || !rooms.available()) return
      if (detail.invite) invite(); else { setOpen(true); setError(false) }
    }
    window.addEventListener('dsh-mobile-members', show)
    return () => window.removeEventListener('dsh-mobile-members', show)
  }, [current, rooms, invite])
  useEffect(() => { if (open) dialog.current?.showModal(); else dialog.current?.close() }, [open])
  const edit = async (name: string) => {
    if (!current) return
    const generation = epoch.current; close()
    if (membersUi) {
      const node = await membersUi.edit(current, name, () => {
        setEditor(undefined)
        void rooms.refresh(current, true)
      }).catch(() => null)
      if (epoch.current !== generation || rooms.membersUi !== membersUi) return
      if (node != null) { setEditor({ sessionId: current, node }); return }
    } else if (await openRoomMemberSettings(document, name, () => epoch.current === generation)) return
    if (epoch.current === generation) { setError(true); setOpen(true) }
  }
  // The official workspace service is the only navigation writer; it throws synchronously on failure.
  const openChat = (childSessionId: string) => {
    prepareNavigation()
    try { navigation.workspace.openSession(childSessionId as Parameters<NavigationCapabilities['workspace']['openSession']>[0]); close() }
    catch { setError(true); setOpen(true) }
  }
  return <>
    {editor?.sessionId === current && editor?.node}
    {room && <button data-mobile-members-open data-mobile-member-editor={membersUi ? '' : undefined} aria-label={t('members')} onClick={() => { setOpen(true); setError(false) }}><MobileIcon name="members"/><small>{room.members.length}</small></button>}
    {createPortal(<dialog ref={dialog} data-mobile-room-dialog data-mobile-tools-dialog aria-label={t('members')} onClose={() => setOpen(false)}>
      <div data-mobile-tools-handle/>
      <header><strong>{t('members')}</strong><button aria-label={t('done')} onClick={close}><MobileIcon name="close"/></button></header>
      {error && <p role="alert">{t('roomActionUnavailable')}</p>}
      <p data-mobile-room-hint>{t('membersHint')}</p>
      {room?.members.map(m => {
        const run = room.runs.find(r => r.member === m.name)
        return <div data-mobile-member-row key={m.name}>
          <button data-mobile-member-chat disabled={!m.childSessionId} onClick={() => { if (m.childSessionId) openChat(m.childSessionId) }}>
            <span data-mobile-avatar><MobileIcon name={m.kind === 'main-agent' ? 'compose' : 'members'} size={20}/></span>
            <span><strong>{m.name}</strong><small>{m.provider ?? t('mainMember')} · {m.kind === 'main-agent' ? t('currentConversation') : run?.state === 'running' ? t('running') : run?.state === 'failed' ? t('memberFailed') : m.childSessionId ? t('openMemberChat') : t('awaitingMember')}</small></span>
          </button>
          {m.kind !== 'main-agent' && <button aria-label={`${t('memberSettings')} ${m.name}`} onClick={() => void edit(m.name)}><MobileIcon name="settings" size={20}/></button>}
        </div>
      })}
      {canInvite && <button data-mobile-room-primary onClick={invite}><MobileIcon name="plus" size={18}/>{t('inviteMember')}</button>}
    </dialog>, document.body)}
  </>
}
