import { useEffect, useState, useSyncExternalStore } from 'react'
import { PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { Invitations } from './invitation-ui.tsx'
import { PeopleStore, humanAuthor, authorSide, type HumanAuthor } from './people.ts'
import css from './people.module.css'

/** Room owns the optional seat; absence never replaces its native Agent roster. */
export function applyPeople(ctx: any): void {
  ctx.inject(['remote.room'], (scope: any) => {
    const remote = scope.get('remote.room')
    if (typeof remote?.getParticipants !== 'function') return
    const viewer = !!(globalThis as any).__DSH_LIVESHARE_VIEWER__
    const store = new PeopleStore(async sessionId => {
      const result = await remote.getParticipants({ sessionId })
      if (!result?.ok) throw Error('无法读取协作者')
      return result.value
    })
    scope.provide('collaborationPeopleUi', { refresh: (id: string) => store.refresh(id) })
    function usePeople(sessionId: string) {
      const value = useSyncExternalStore(store.subscribe, () => store.snapshot(sessionId))
      useEffect(() => { if (!store.snapshot(sessionId)) void store.refresh(sessionId) }, [sessionId])
      return value
    }
    function People({ sessionId }: { sessionId: string }) {
      const state = usePeople(sessionId)
      const [open, setOpen] = useState(false)
      const shares = viewer ? undefined : scope.get('remote.liveshareShares')
      useEffect(() => {
        const refresh = () => { void store.refresh(sessionId) }
        refresh(); window.addEventListener('focus', refresh)
        const timer = setInterval(refresh, 15000)
        return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
      }, [sessionId])
      if (!state?.available && !viewer) return null
      return <PanelRoot className={css.people}>
        <div className={css.heading}><strong>协作者</strong>{shares && <button type="button" aria-label="邀请真人协作者" onClick={() => setOpen(true)}>邀请与权限</button>}<button type="button" onClick={() => { void store.refresh(sessionId) }}>刷新</button></div>
        {!state?.available ? <p role="status">协作者列表暂不可用，请刷新；这不代表当前会话没有其他成员。</p> : <>
          <div className={css.person}><span className={css.avatar}>宿</span><div><strong>宿主用户</strong><small>宿主管理 · 历史消息未记录个人账号</small></div></div>
          {state.people.map(person => <div className={css.person} key={person.identityKey} data-person-key={person.identityKey}>
            <span className={css.avatar}>{person.label.slice(0, 1).toUpperCase()}</span><div><strong>{person.label}</strong><small>{person.identityKey}</small></div><span>{person.mode === 'write' ? '参与对话' : '只读'} · 已授权</span>
          </div>)}
          {state.additionalAccess && <p>此会话另有组织或其他分享授权，以上不是完整访问名单。</p>}
          <p>这里显示当前会话的账号授权，不表示成员在线。Agent 仍使用下方的成员配置。</p>
        </>}
        {open && shares && <Invitations ctx={scope} shares={shares} sessionId={sessionId} title="当前会话" close={() => setOpen(false)} />}
      </PanelRoot>
    }
    function Author({ sessionId, matched }: { sessionId: string; matched: HumanAuthor }) {
      const state = usePeople(sessionId)
      if (!viewer && (!state?.available || state.people.length === 0 && !state.additionalAccess)) return null
      const side = authorSide(matched, viewer, state?.currentIdentityKey)
      return <span className={css.author} data-collaboration-author data-side={side} data-author-key={matched.key ?? 'host'}>
        <span className={css.avatar} aria-hidden>{matched.name.slice(0, 1).toUpperCase()}</span><strong>{matched.name}</strong>
      </span>
    }
    scope.slots.inject('room.members.people', () => scope.slots.register({ name: 'room.members.people', id: 'collaboration-people' }, People))
    scope.slots.inject('conversation.chat.user.before', () => scope.slots.register({ name: 'conversation.chat.user.before', priority: -20,
      select: (props: any) => props.kind === 'user' ? humanAuthor(props.source) ?? null : null,
    }, Author))
  })
}
