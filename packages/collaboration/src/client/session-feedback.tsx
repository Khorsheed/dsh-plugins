import { useEffect, useRef, useState } from 'react'
import { MembershipPanel } from './members-ui.tsx'
import css from './style.module.css'

interface Note { seq: number; author: string; text: string }
function Feedback({ ctx, sessionId, close }: { ctx: any; sessionId: string; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [notes, setNotes] = useState<Note[]>([]), [draft, setDraft] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const key = useRef(crypto.randomUUID())
  const call = async (method: string, fields: object, signal?: AbortSignal) => {
    const answer = await ctx.connection.rpc.call('/api', 'collaborationMembers/' + method, { args: { request: { sessionId, ...fields } } }, signal)
    if (!answer.ok) throw Error(answer.error.message)
    return answer.value
  }
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const rows = await call('feedback', {}, controller.signal)
        if (!controller.signal.aborted) setNotes(rows)
      } catch (cause) { if (!controller.signal.aborted) setError(String(cause)) }
      if (!controller.signal.aborted) timer = setTimeout(read, 1500)
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [ctx, sessionId])
  return <dialog ref={dialog} className={css.dialog} onClose={close} aria-label="会话留言">
    <div className={css.members}><header className={css.memberHeader}><h3>会话留言</h3><button onClick={close}>关闭</button></header>
    {notes.map(n => <div key={n.seq}><strong>{n.author}</strong><p>{n.text}</p></div>)}
    <form className={css.memberForm} onSubmit={async e => {
      e.preventDefault(); if (busy || !draft.trim()) return
      setBusy(true); setError('')
      try { await call('addFeedback', { id: key.current, text: draft }); key.current = crypto.randomUUID(); setDraft('') }
      catch (cause) { setError(String(cause)) } finally { setBusy(false) }
    }}><label>给参与者留言<textarea maxLength={4000} disabled={busy} value={draft} onChange={e => { key.current = crypto.randomUUID(); setDraft(e.target.value) }} /></label>
    <button className={css.primaryAction} disabled={busy || !draft.trim()}>发送留言</button></form>{error && <p role="alert">{error}</p>}</div></dialog>
}

/** Human feedback stays on the session log without submitting a model turn. */
export function registerFeedback(ctx: any, ownerView: boolean) {
  function Action({ sessionId, useSessionAccess }: any) {
    const [open, setOpen] = useState(false), [share, setShare] = useState(false)
    const sharing = useRef<HTMLDialogElement>(null)
    useEffect(() => { if (share) sharing.current?.showModal() }, [share])
    const allowed = useSessionAccess(sessionId, 'collaborationMembers/addFeedback')
    if (!allowed) return null
    return <>{ownerView && <button className={css.inviteTrigger} onClick={() => setShare(true)}>分享会话</button>}
      {share && <dialog ref={sharing} className={css.dialog} aria-label="分享会话" onClose={() => setShare(false)}>
        <button onClick={() => setShare(false)}>关闭</button><MembershipPanel key={sessionId} ctx={ctx} initialSessionId={sessionId} />
      </dialog>}<button className={css.inviteTrigger} onClick={() => setOpen(true)}>留言</button>
      {open && <Feedback key={sessionId} ctx={ctx} sessionId={sessionId} close={() => setOpen(false)} />}</>
  }
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'collaboration-feedback', order: -7 }, Action))
}
