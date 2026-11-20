import { useEffect, useRef, useState } from 'react'
import { MembershipPanel } from './members-ui.tsx'
import css from './style.module.css'

export function registerSessionShare(ctx: any) {
  function Action({ sessionId }: any) {
    const [share, setShare] = useState(false)
    const sharing = useRef<HTMLDialogElement>(null)
    useEffect(() => { if (share) sharing.current?.showModal() }, [share])
    return <><button className={css.inviteTrigger} onClick={() => setShare(true)}>分享会话</button>
      {share && <dialog ref={sharing} className={`${css.dialog} ${css.shareDialog}`} aria-label="分享会话" onClose={() => setShare(false)}>
        <header className={css.shareHeading}><h2>分享会话</h2><button type="button" aria-label="关闭" onClick={() => sharing.current?.close()}>×</button></header>
        <MembershipPanel key={sessionId} ctx={ctx} initialSessionId={sessionId} />
      </dialog>}</>
  }
  for (const name of ['conversation.hero.options', 'conversation.session.header.utilities']) {
    ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'collaboration-session-share', order: -7 }, Action))
  }
}
