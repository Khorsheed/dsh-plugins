/**
 * One roster card: identity, avatar block, role, status chip, actions.
 * Extracted from MembersView so the invite/edit dialog can render the same
 * card as its live preview — `preview` drops the action foot (the preview
 * member has no session to jump to and nothing to edit or remove) and is
 * always rendered idle (no run to report).
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { RoomMember, RoomMemberRun } from '../types.ts'
import { formatDurationMs } from './format.ts'
import { memberColor } from './member-color.ts'
import type { MembersViewProps } from './slots.ts'
import css from './MembersView.module.css'

/** One roster card: identity, avatar block, role, status chip, actions. */
export function MemberCard({
  member, run, elapsedMs, openSession, onEdit, onRemove, t, modelHint, modeHint, coordinator = false, onPromote, preview = false, removal, onLocate, activity,
}: {
  /** The member's background work, one read-only line under the head (the members page only; never in the dialog preview). */
  readonly activity?: ReactNode
  /** Reveal this member in the team page. */
  readonly onLocate?: (() => void) | undefined
  /** The open removal confirmation, rendered inside the card. */
  readonly removal?: ReactNode
  readonly coordinator?: boolean
  readonly onPromote?: (() => void) | undefined
  readonly member: RoomMember
  readonly run: RoomMemberRun | undefined
  /** Tick-driven elapsed for a running member (undefined otherwise). */
  readonly elapsedMs: number | undefined
  readonly openSession: MembersViewProps['openSession']
  readonly onEdit: () => void
  readonly onRemove: () => void
  readonly t: MembersViewProps['t']
  /**
   * The effective-model hint, appended to the provider/kind line (`kimi-cli ·
   * kimi-code/k3`): the member's memberModel read (CLI) or the session's
   * official directory selection (main agent). Absent = no hint (pre-broker
   * behavior).
   */
  readonly modelHint?: ReactNode
  /** The member's localized mode name; absent when it has no mode. */
  readonly modeHint?: string | undefined
  /** True = the dialog's live preview: no action foot. */
  readonly preview?: boolean
}): ReactNode {
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const instructionsRef = useRef<HTMLParagraphElement | null>(null)
  useEffect(() => {
    if (expanded) return
    const element = instructionsRef.current
    if (element !== null) setOverflowing(element.scrollHeight > element.clientHeight + 1)
  }, [member.instructions, expanded])

  const color = memberColor(member.name)
  const child = member.childSessionId
  const running = run?.state === 'running'
  const failed = run?.state === 'failed'
  return (
    <div className={css.card} data-member={member.name}>
      <div className={css.head}>
        {/* The dialog preview keeps the tile neutral (the stylesheet's
            fallback); the name-hash color joins once the member is seated. */}
        <span
          className={css.avatarTile}
          style={preview ? undefined : { '--member-color': color } as CSSProperties}
          aria-hidden
        >
          {member.name.slice(0, 1).toUpperCase()}
        </span>
        <span className={css.identity}>
          <span className={css.nameRow}>
            <span className={css.name}>{member.name}</span>
            {member.role !== undefined && <span className={css.role}>{member.role}</span>}
            {modeHint !== undefined && <span className={css.mode} title={modeHint}>{modeHint}</span>}
          </span>
          {coordinator && <span className={css.hint}>{t('coordinator.label')}</span>}
          <span className={css.hint}>
            {member.kind === 'main-agent' ? t('member.kind.main') : member.provider ?? ''}
            {member.machine && <>{' · '}{member.machine.name}{' / '}{member.machine.workspace}</>}
            {modelHint !== undefined && modelHint !== '' && <>{' · '}{modelHint}</>}
          </span>
        </span>
        {running ? (
          <button
            type="button"
            className={css.chipRunning}
            title={t('speech.jump')}
            disabled={child === undefined}
            onClick={() => { if (child !== undefined) openSession(child) }}
          >
            {`${t('members.status.running')} · ${formatDurationMs(elapsedMs ?? 0)}`}
          </button>
        ) : (
          <span className={failed ? css.chipFailed : css.chipIdle}>
            {failed ? t('members.status.failed') : t('members.status.idle')}
          </span>
        )}
      </div>
      {!preview && activity}
      {member.kind !== 'main-agent' && (
        member.instructions === undefined ? (
          <p className={css.instructionsEmpty}>{t('members.instructions.empty')}</p>
        ) : (
          <div className={css.instructionsBlock}>
            <p
              ref={instructionsRef}
              className={expanded ? css.instructionsExpanded : css.instructions}
              title={expanded ? undefined : member.instructions}
            >
              {member.instructions}
            </p>
            {(overflowing || expanded) && (
              <button
                type="button"
                className={css.expandToggle}
                onClick={() => { setExpanded(value => !value) }}
              >
                {expanded ? t('members.instructions.collapse') : t('members.instructions.expand')}
              </button>
            )}
          </div>
        )
      )}
      {!preview && (
        <div className={css.foot}>
          {!coordinator && onPromote !== undefined && <button type="button" className={css.action} disabled={running} onClick={onPromote}>{t('coordinator.promote')}</button>}
          {member.kind === 'main-agent' && (
            <span className={css.actions}>
              {onLocate !== undefined && <button type="button" className={css.action} onClick={onLocate}>{t('team.locate')}</button>}
              {/* The room's own agent: name, role, instructions and the session model. */}
              <button type="button" className={css.action} onClick={onEdit}>{t('members.edit')}</button>
            </span>
          )}
          {member.kind !== 'main-agent' && (
            <span className={css.actions}>
              {onLocate !== undefined && <button type="button" className={css.action} onClick={onLocate}>{t('team.locate')}</button>}
              <button
                type="button"
                className={css.action}
                disabled={child === undefined}
                onClick={() => { if (child !== undefined) openSession(child) }}
              >
                {t('members.trajectory')}
              </button>
              <button type="button" className={css.action} onClick={onEdit}>
                {t('members.edit')}
              </button>
              <button
                type="button"
                className={removal === undefined ? css.action : `${css.action} ${css.removeOpen}`}
                aria-expanded={removal !== undefined}
                onClick={onRemove}
              >
                {t('members.remove')}
              </button>
            </span>
          )}
        </div>
      )}
      {removal}
    </div>
  )
}
