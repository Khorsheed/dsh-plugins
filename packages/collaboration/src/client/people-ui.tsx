import { ProfileEditor } from './profile-editor.tsx'
import { avatarOf, defaultOwner, type OwnerProfile, type Profile } from '../profile.ts'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { Invitations } from './invitation-ui.tsx'
import { PeopleStore, humanAuthor, authorSide, actorKey, type HumanAuthor } from './people.ts'
import { SessionInvite } from './session-share.tsx'
import { Button, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './people.module.css'

/** Room owns the optional seat; absence never replaces its native Agent roster. */
export function applyPeople(ctx: any): void {
  ctx.inject(['connection'], (scope: any) => {
    const member = (globalThis as any).__DSH_COLLABORATION_MEMBER__
    const legacy = !!(globalThis as any).__DSH_LIVESHARE_VIEWER__
    const viewer = legacy || !!member
    const store = new PeopleStore(async sessionId => {
      let accessEnabled: boolean | undefined
      let ownerProfiles: OwnerProfile[] | undefined
      if (!legacy) {
        const current = await scope.connection.rpc.call('/api', 'collaborationMembers/people', { args: { request: { sessionId } } })
        if (current.ok) { accessEnabled = current.value.available; ownerProfiles = current.value.ownerProfiles }
        if (current.ok && (current.value.available || member)) return { ...current.value, accessEnabled }
      }
      const remote = scope.get('remote.room')
      if (!remote?.getParticipants) return { available: false, accessEnabled, ownerProfiles, people: [], additionalAccess: false }
      const result = await remote.getParticipants({ sessionId }).catch(() => undefined)
      if (!result?.ok) return { available: false, accessEnabled, ownerProfiles, people: [], additionalAccess: false }
      return { ...result.value, accessEnabled, ownerProfiles }
    })
    scope.provide('collaborationPeopleUi', { refresh: (id: string) => store.refresh(id), admissionChanged: () => store.invalidate() })
    function usePeople(sessionId: string) {
      const value = useSyncExternalStore(store.subscribe, () => store.snapshot(sessionId))
      useEffect(() => { if (sessionId && !value) void store.refresh(sessionId) }, [sessionId, value])
      return value
    }
    function InviteAction({ sessionId }: { sessionId: string }) {
      const state = usePeople(sessionId)
      return state?.accessEnabled === true ? <SessionInvite ctx={scope} sessionId={sessionId} iconOnly /> : null
    }
    if (!viewer) for (const name of ['conversation.hero.options', 'conversation.session.header.utilities']) {
      scope.slots.inject(name, () => scope.slots.register({ name, id: 'collaboration-session-share', order: -7 }, InviteAction))
    }
    function People({ sessionId, embedded = false }: { sessionId: string; embedded?: boolean }) {
      const state = usePeople(sessionId)
      const [open, setOpen] = useState(false)
      const [editing, setEditing] = useState(false)
      const owner = state?.ownerProfiles?.at(-1) ?? defaultOwner
      const rows = [
        ...(!viewer || state?.available ? [{ id: 'owner', profile: owner, role: owner.name === defaultOwner.name ? '' : '管理员', self: !viewer }] : []),
        ...(state?.available ? state.people.map(p => ({ id: p.identityKey, profile: { name: p.label, avatar: p.avatar ?? '' },
          role: p.mode === 'write' ? '协作者' : '只读', self: !!member && p.identityKey === state.currentIdentityKey })) : []),
      ]
      const mine = rows.find(row => row.self)
      async function saveProfile(profile: Profile) {
        const result = await scope.connection.rpc.call('/api', 'collaborationMembers/profile', { args: { request: { sessionId, ...profile } } })
        if (!result.ok) throw Error(result.error?.message ?? '保存失败。')
        store.invalidate()
        await store.refresh(sessionId)
      }
      const shares = viewer ? undefined : scope.get('remote.liveshareShares')
      useEffect(() => {
        const refresh = () => { void store.refresh(sessionId) }
        refresh(); window.addEventListener('focus', refresh)
        // Other participants may join from another browser while this roster is open.
        const timer = setInterval(() => { if (!document.hidden) refresh() }, 30000)
        return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
      }, [sessionId])
      return <PanelRoot className={css.people}>
        <section className={css.roster} data-embedded={embedded || undefined} aria-label="会话成员">
          <header className={css.heading}>
            <h3>协作者 {state && <small>{rows.length} 人</small>}</h3>
            <div className={css.controls}>
              {!viewer && state?.accessEnabled === true && <SessionInvite ctx={scope} sessionId={sessionId} />}
              {shares && <details><summary>更多操作</summary><button type="button" onClick={() => setOpen(true)}>官方 Liveshare 分享</button></details>}
              <Button variant="ghost" size="sm" aria-label="刷新成员" title="刷新成员" icon={<IconRefreshOutlineRegular size={16} />} onClick={() => { void store.refresh(sessionId) }} />
            </div>
          </header>
          <ul className={css.personList}>
            {rows.map(row => <li className={css.person} key={row.id} data-person-key={row.id}>
              <span aria-hidden className={css.avatar}>{avatarOf(row.profile)}</span>
              <strong>{row.profile.name}</strong><small>{[row.role, row.self ? '你' : ''].filter(Boolean).join(' · ')}</small>
              {row.self && state?.accessEnabled !== undefined && <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>编辑资料</Button>}
            </li>)}
          </ul>
          {editing && mine && <ProfileEditor profile={mine.profile} save={saveProfile} close={() => setEditing(false)} />}
          {!viewer && state?.accessEnabled === false && <p className={css.note}>「{scope.get('collaborationUi')?.connections?.currentName() || '当前开发机'}」的协作者接入已关闭 <button onClick={() => scope.get('collaborationUi')?.openHostSettings()}>前往开启 ›</button></p>}
          {!state ? <p role="status">正在读取成员…</p> : !state.available ?
            (state.accessEnabled === false && !viewer ? null : <p role="status">暂时无法读取成员，请刷新重试。</p>) : <>
            {state.additionalAccess && <p>另有成员通过其他分享方式访问此会话。</p>}
          </>}
        </section>
        {open && shares && <Invitations ctx={scope} shares={shares} sessionId={sessionId} title="当前会话" close={() => setOpen(false)} />}
      </PanelRoot>
    }
    const sourceTimes = new WeakMap<object, number>()
    function Author({ sessionId, matched, source }: { sessionId: string; matched: HumanAuthor; source: object }) {
      const state = usePeople(sessionId)
      if (!viewer && matched.host && (!state?.available || state.people.length === 0 && !state.additionalAccess)) return null
      let profile: Profile = { name: matched.name, avatar: state?.people.find(p => p.identityKey === matched.key)?.avatar ?? '' }
      if (matched.host && state?.ownerProfiles?.length && source) {
        if (!sourceTimes.has(source)) {
          const chat = scope.get('uiConversation')?.binding(sessionId)?.target('chat')?.getSnapshot()
          for (const node of chat?.nodes?.values() ?? []) {
            const data = node.data
            if (data?.kind === 'user' && data.source && typeof data.source === 'object') sourceTimes.set(data.source, data.time)
          }
        }
        const time = sourceTimes.get(source)
        if (time !== undefined) profile = state.ownerProfiles.findLast(p => p.since <= time) ?? defaultOwner
      }
      const side = authorSide(matched, viewer, state?.currentIdentityKey ?? actorKey(member?.actor))
      return <span className={css.author} data-collaboration-author data-side={side} data-author-key={matched.key ?? 'host'}>
        <span className={css.avatar} aria-hidden>{avatarOf(profile)}</span><strong>{profile.name}</strong>
      </span>
    }
    function EmptyMembers({ sessionId }: { sessionId: string }) {
      const state = usePeople(sessionId)
      const dialog = useRef<HTMLDialogElement>(null)
      const [opened, setOpened] = useState(false)
      useEffect(() => { if (opened) dialog.current?.showModal() }, [opened])
      if (!state?.people.length) return null
      return <><button type="button" onClick={() => setOpened(true)}>成员</button>
        {opened && <dialog ref={dialog} aria-label="会话成员" onClose={() => setOpened(false)}>
          <button type="button" onClick={() => dialog.current?.close()}>关闭</button><People sessionId={sessionId} />
        </dialog>}</>
    }
    scope.slots.inject('conversation.hero.options', () => scope.slots.register({
      name: 'conversation.hero.options', id: 'collaboration-empty-members',
    }, EmptyMembers))
    scope.inject(['sessions'], (sessionScope: any) => {
      sessionScope.slots.inject('conversation.view', () => {
        let roomTab = false, active: string | undefined, remove: (() => void) | undefined
        const sync = () => {
          const visible = !roomTab && !!active && (!viewer || !!store.snapshot(active)?.people.length)
          if (visible && !remove) remove = sessionScope.slots.register({
            name: 'conversation.view', id: 'collaboration-members', order: 20, label: () => '成员',
          }, People)
          if (!visible && remove) { remove(); remove = undefined }
        }
        const refresh = () => { if (active) void store.refresh(active) }
        const select = () => {
          const rows = sessionScope.sessions.list.getSnapshot().byId
          const id = (Object.values(rows) as any[]).find(row => row.retainedBy?.mainView > 0)?.id
          if (id !== active) { active = id; sync(); refresh() }
        }
        const stopRoom = sessionScope.slots.inject('room.members.people', () => {
          roomTab = true; sync()
          return () => { roomTab = false; sync() }
        })
        const stopPeople = store.subscribe(sync), stopSession = sessionScope.sessions.list.subscribe(select)
        select(); window.addEventListener('focus', refresh)
        return () => {
          active = undefined; stopRoom?.(); stopPeople(); stopSession(); remove?.()
          window.removeEventListener('focus', refresh)
        }
      })
    })
    scope.slots.inject('room.members.people', () => scope.slots.register({ name: 'room.members.people', id: 'collaboration-people' }, (props: { sessionId: string }) => <People {...props} embedded />))
    scope.slots.inject('conversation.chat.user.before', () => scope.slots.register({ name: 'conversation.chat.user.before', priority: -20,
      select: (props: any) => props.kind === 'user' ? humanAuthor(props.source) ?? null : null,
    }, Author))
  })
}
