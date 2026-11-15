import { useEffect, useMemo, useRef, useState } from 'react'
import { PanelHeader, PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { currentRoomScope, SessionInvitations, singleRecipient, type InvitationRead, type ShareRemote } from './invitations.ts'
import css from './style.module.css'

/** Pure UI integration: there is no preset-owned tool row to gate this owner administration surface. */
export function applyInvitations(ctx: any): void {
  if ((globalThis as any).__DSH_LIVESHARE_VIEWER__ !== undefined) return
  ctx.inject(['remote.liveshareShares'], (scope: any) => {
    const shares: ShareRemote = scope.get('remote.liveshareShares')
    if (!['create', 'list', 'stop', 'addSessions', 'setCapabilities', 'capabilities', 'identity', 'relay'].every(key => typeof (shares as any)?.[key] === 'function')) return
    function Action({ sessionId, useSessions }: any) {
      const title = useSessions((state: any) => state.byId[sessionId]?.displayTitle) ?? sessionId
      const [open, setOpen] = useState(false)
      return <><button type="button" className={css.inviteTrigger} aria-label="管理协作者" onClick={() => setOpen(true)}>协作</button>
        {open && <Invitations key={sessionId} ctx={scope} shares={shares} sessionId={sessionId} title={title} close={() => setOpen(false)} />}</>
    }
    scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
      name: 'conversation.session.header.utilities', id: 'collaboration-invitations', order: -8,
    }, Action))
  })
}

export function Invitations({ ctx, shares, sessionId, title, close }: {
  ctx: any; shares: ShareRemote; sessionId: string; title: string; close: () => void
}) {
  const controller = useMemo(() => new SessionInvitations(shares, sessionId, () => currentRoomScope(ctx, sessionId)), [ctx, shares, sessionId])
  const [state, setState] = useState<InvitationRead>(), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [recipient, setRecipient] = useState(''), [lifetime, setLifetime] = useState('1440'), [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let active = true
    void controller.read().then(value => { if (active) setState(value) }).catch(e => { if (active) setError(String(e.message ?? e)) })
    return () => { active = false }
  }, [controller])
  useEffect(() => {
    if (!busy) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [busy])
  const attempt = async (operation: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try { await operation(); setState(await controller.read()); await ctx.get('collaborationPeopleUi')?.refresh(sessionId) }
    catch (e) { setError(e instanceof Error ? e.message : '操作失败，请重试。') }
    finally { setBusy(false) }
  }
  const ready = state?.identity === 'verified'
  return <dialog ref={dialog} className={css.dialog} aria-label="协作者" onCancel={event => { if (busy) event.preventDefault(); else close() }} onClose={close}>
    <button className={css.close} aria-label="关闭协作者管理" disabled={busy} onClick={close}>×</button>
    <PanelRoot className={css.panel}>
      <PanelHeader title="协作者" moreLabel="更多" />
      <div className={css.content} data-collaboration-invitations>
        <strong>{title}</strong>
        <p>邀请对方在同一会话中交流、继续已有 Agent 的工作。Agent 沿用这台开发机的配置。</p>
        {!state && !error && <p role="status">正在读取分享状态…</p>}
        {state && !ready && <p role="status">{state.identity === 'unconfigured' ? '当前开发机尚未配置分享服务。' : '当前开发机的分享登录尚未验证。'}请先在会话原生「分享」中配置服务地址并登录，再刷新。</p>}
        <form className={css.form} onSubmit={event => { event.preventDefault(); void attempt(async () => {
          const created = await controller.invite(recipient, title, Number(lifetime))
          setLink(created); setRecipient(''); setNotice('邀请已创建，仅指定账号可使用。')
        }) }}>
          <label>对方账号身份标识<input aria-label="协作者身份标识" value={recipient} onChange={e => setRecipient(e.target.value)} maxLength={2048} placeholder="提供方:租户:账号" required disabled={busy || !ready} /></label>
          <p>填写认证服务提供的完整身份标识；显示名称不能用于授权。</p>
          <label>邀请有效期<select aria-label="邀请有效期" value={lifetime} onChange={e => setLifetime(e.target.value)} disabled={busy || !ready}>
            <option value="60">1 小时</option><option value="1440">1 天</option><option value="10080">7 天</option>
          </select></label>
          <div className={css.actions}><button type="submit" disabled={busy || !ready}>创建参与邀请</button>
            <button type="button" disabled={busy} onClick={() => void attempt(async () => {})}>刷新</button></div>
        </form>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {link && <label>邀请链接<input aria-label="邀请链接" readOnly value={link} onFocus={e => e.target.select()} /></label>}
        <p>对方可在自己的实例中打开「插件 → 开发机连接 → 接受协作邀请」，保存此链接。访问仍须通过分享账号授权。</p>
        {state && !state.shares.length && <p>当前会话还没有分享。</p>}
        <div className={css.invitationList}>{state?.shares.map(share => {
          const recipientKey = singleRecipient(share.access)
          return <section className={css.invitationRow} key={share.shareId} data-share-id={share.shareId}>
            <strong>{recipientKey ?? '其他分享'}</strong>
            <span>{share.expiresAt && Date.parse(share.expiresAt) <= Date.now() ? '已过期' : '已授权'} · {share.sessionMode === 'write' ? '参与对话' : '只读'}{share.expiresAt ? ` · 到期 ${new Date(share.expiresAt).toLocaleString()}` : ''}</span>
            <span>{share.online ? '分享通道可用' : '分享通道暂未连接'}，不代表协作者在线。</span>
            <span>{recipientKey ? '单独管理此账号的分享授权' : '此分享并非单人授权；停止后所有使用它的人都会失去访问。'}</span>
            <div className={css.actions}>
              {recipientKey && <button disabled={busy} onClick={() => void attempt(async () => { await controller.syncMembers(share.shareId); setNotice('已更新当前 Room 成员的访问范围。') })}>同步成员访问</button>}
              <button disabled={busy} onClick={() => { setLink(share.link) }}>显示链接</button>
              <button disabled={busy} onClick={() => void attempt(async () => {
                const stopped = await controller.stop(share.shareId)
                if (link === share.link) setLink('')
                setNotice(stopped.relay === 'unreachable' ? '本机已停止此分享；分享服务暂不可达，远端记录仍需清理。' : '已停止此分享。此账号若有其他授权，仍可通过其他入口访问。')
              })}>停止此分享</button>
            </div>
          </section>
        })}</div>
      </div>
    </PanelRoot>
  </dialog>
}
