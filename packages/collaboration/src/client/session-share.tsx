import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button, IconCloseOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { MembershipPanel } from './members-ui.tsx'
import css from './style.module.css'

const noSubscription = () => () => {}

export function SessionInvite({ ctx, sessionId, iconOnly = false }: { ctx: any; sessionId: string; iconOnly?: boolean }) {
  const list = ctx.get('sessions')?.list
  const shareable = useSyncExternalStore(list?.subscribe ?? noSubscription, () => {
    const row = list?.getSnapshot().byId[sessionId]
    return !row?.blank && row?.origin !== 'subagent'
  })
  if (!shareable) return null
  return <InviteButton key={sessionId} ctx={ctx} sessionId={sessionId} iconOnly={iconOnly} />
}

function InviteButton({ ctx, sessionId, iconOnly }: { ctx: any; sessionId: string; iconOnly: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) ref.current?.showModal() }, [open])
  return <>
    <Button size="sm" variant={iconOnly ? 'ghost' : 'outline'} aria-label="邀请协作者" title="邀请协作者"
      aria-haspopup="dialog" icon={<IconPlusOutlineRegular size={16} />} onClick={() => setOpen(true)}>
      {!iconOnly && '邀请协作者'}
    </Button>
    {open && <dialog ref={ref} className={`${css.dialog} ${css.shareDialog}`} aria-label="邀请协作者" onClose={() => setOpen(false)}>
      <header className={css.shareHeading}><h2>邀请协作者</h2>
        <Button variant="ghost" size="sm" aria-label="关闭" onClick={() => ref.current?.close()} icon={<IconCloseOutlineRegular size={16} />} />
      </header>
      <MembershipPanel key={sessionId} ctx={ctx} initialSessionId={sessionId} />
    </dialog>}
  </>
}
