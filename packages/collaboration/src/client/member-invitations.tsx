import type { Member, WorkspaceInvite } from '../access/members.ts'
import css from './style.module.css'

const inviteTime = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

interface Props {
  invitations: WorkspaceInvite[]
  members: Member[]
  busy: boolean
  copyLink(invite: WorkspaceInvite): void
  withdraw(id: string): void
}

export function MemberInvitations({ invitations, members, busy, copyLink, withdraw }: Props) {
  const active = [], history = []
  const now = Date.now()
  for (const invite of [...invitations].reverse()) {
    const joined = members.find(member => member.id === invite.memberId)
    const closed = invite.revoked || (invite.expiresAt !== null && invite.expiresAt <= now) || (!joined && invite.claimUntil <= now)
    const title = joined?.name ?? (invite.recipient ? invite.recipient.subjectId : invite.singleUse ? '一次性邀请链接' : '旧版邀请')
    const status = invite.revoked ? '已撤销' : closed ? '已到期' : joined ? '已加入' : invite.singleUse ? '待接受' : '已停止领取'
    const row = <li className={css.invitationItem} key={invite.id}>
      <div className={css.inviteIdentity}>
        <strong>{title}</strong><span className={css.inviteStatus} data-active={!closed}>{status}</span>
        {!closed && <small>{joined ? (invite.expiresAt ? '访问到期 ' + inviteTime.format(invite.expiresAt) : '长期有效') : '领取截止 ' + inviteTime.format(Math.min(invite.claimUntil, invite.expiresAt ?? Infinity))}</small>}
      </div>
      {!closed && <div className={css.inviteActions}>
        {(invite.singleUse && !joined) && <button type="button" onClick={() => copyLink(invite)}>复制链接</button>}
        <button type="button" disabled={busy} onClick={() => withdraw(invite.id)}>{joined ? '撤销本次分享' : '取消邀请'}</button>
      </div>}
    </li>
    if (closed) history.push(row)
    else active.push(row)
  }
  return <>
    {active.length > 0 && <section className={css.inviteGroup}><h4>当前邀请</h4><ul>{active}</ul></section>}
    {history.length > 0 && <details className={css.inviteHistory}><summary>历史邀请 <span>{history.length}</span></summary><ul>{history}</ul></details>}
  </>
}
