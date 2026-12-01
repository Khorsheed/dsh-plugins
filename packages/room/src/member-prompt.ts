import { roomEvents } from './records.ts'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { coordinatorMember, isCompactCommand, memberId, pendingInstructions, replay, roomChangesSince } from './journal.ts'
import { envelopeLine } from './messaging.ts'
import { RESTART_CONTINUE_NOTE } from './restart-interrupted.ts'
import { RESTART_CONTINUE_TEXT } from './restart-continue.ts'
import type { RoomDispatchAttachment, RoomMember, RoomRelay, RoomState } from './types.ts'

export function withAttachmentPaths(text: string, attachments: readonly RoomDispatchAttachment[] | undefined): string {
  if (attachments === undefined || attachments.length === 0) return text
  const lines = attachments.map((entry) => {
    const label = `${entry.kind === 'image' ? '图片' : '文件'}${entry.name === undefined ? '' : ` ${entry.name}`}`
    return `- ${label}：${entry.path ?? '（宿主没有给出本地路径，打不开就告诉人）'}`
  })
  return [text, '', '人随消息附了这些附件，用你自己的读取工具打开（图片用能看图的读取工具）：', ...lines].join('\n')
}

export interface MemberPromptPackage {
  readonly prompt: string
  readonly carried: readonly RoomRelay[]
  readonly heldCarried: readonly number[]
}

function briefingSection(state: RoomState, member: RoomMember, instructions: string | undefined, coordinator: RoomMember | undefined): string {
  const others = state.members
    .filter(entry => entry.name !== member.name)
    .map((entry) => {
      const facts = [
        ...coordinator?.name === entry.name ? ['协调者'] : [],
        ...entry.role === undefined ? [] : [entry.role],
        entry.kind === 'main-agent' ? '原生 DSH' : entry.provider ?? '',
      ].filter(Boolean)
      return `- ${entry.name}（${facts.join(' · ')}）`
    })
  return [
    '【房间简报】',
    `你是协作间成员「${member.name}」${member.role === undefined ? '' : `，职责：${member.role}`}${coordinator?.name === member.name ? '，也是本房间的协调者' : ''}。`,
    ...instructions === undefined ? [] : [`你的指令：${instructions}`],
    ...state.goal === undefined ? [] : [`房间目标：${state.goal}`],
    ...others.length === 0 ? [] : ['其他成员：', ...others],
    `联系成员、派活用 ${member.kind === 'cli' ? 'member_message' : 'room_message'}，看房间现状和任务编号用 room_read，用法见工具说明。成员发来的消息开头标着来自谁和消息编号（#m12），没有标注的是人发的；派给你的活，你这一轮的最终回复会自动回报给派活人，不用另外回复。`,
    '要找房间外的会话帮忙（人在消息里 @ 的会话 `@[…](dsh-session:…)`，包括另一个协作间或它的成员），直接用 room_help，不要转给别的成员代问。',
    // Deploying 3080 restarts the instance the member runs in (2026-11-06,
    // kimi-canvas): the deploy script refuses that restart from a CLI member;
    // this line steers every member to the --no-restart path up front.
    '部署到 3080（`pnpm deploy:3080`）会重启你自己所在的实例：先用 `--no-restart` 准备并验证，最后的重启交给协调者或人来做。',
    // A CLI reaches the room's tools (and its mode's) through an MCP server,
    // which some CLIs keep behind tool discovery rather than in the visible list.
    ...member.kind === 'cli' ? [`这些房间工具由名为 dsh-member 的 MCP 服务提供${member.preset === undefined ? '' : `，你挂的「${member.preset}」模式的插件工具也在这个服务里`}；没在工具列表里直接看到时，用工具发现查找 dsh-member 的工具。`, '需要人拍板或补充信息时，用 dsh-member 的 ask_user_question 把问题和选项发给人点选，不要把一串问题写在回复里；它会等人回答后把答案返回给你。'] : [],
    ...coordinator?.name === member.name ? ['作为协调者：普通对话直接回答，小任务派给成员，只在确有需要时建立正式目标。派完活就结束这一轮，回报会自己送到——不要 sleep 等待，也不要用 room_read 查结果。收到回报时用户已经看过成员的原话：需要推进就推进，否则一两句话即可，不要复述或做汇总表。'] : [],
  ].join('\n')
}

function notificationsSection(relays: readonly RoomRelay[]): string {
  return ['【通知】', ...relays.map(relay => `- ${relay.from} 给你的通知: ${relay.content}`)].join('\n')
}

export function isCompactDispatch(events: readonly SessionEvent[], dispatchSeq: number | undefined): boolean {
  if (dispatchSeq === undefined) return false
  const source = events.find(event => event.seq === dispatchSeq)
  return source?.type === 'room/dispatch' && (source.data.origin ?? 'human') === 'human' && isCompactCommand(source.data.text)
}

export function assembleMemberPrompt(
  room: Session,
  member: RoomMember,
  cursor: number | undefined,
  text: string,
  relayIds: readonly string[],
  dispatchSeq: number | undefined,
): MemberPromptPackage {
  const state = replay(roomEvents(room))
  const carried = state.relays.filter(relay =>
    relay.state === 'confirmed' && relay.to === member.name && !relayIds.includes(relay.id))
  const sections: string[] = []
  const events = roomEvents(room)
  const coordinator = coordinatorMember(state, events)
  const handoff = events.filter(event => event.type === 'room/coordinator' && event.data.memberId === memberId(events, member)).at(-1)
  const pending = pendingInstructions(events, member.name, cursor)
  if (cursor === undefined) {
    sections.push(briefingSection(state, member, pending?.instructions, coordinator))
    if (handoff?.type === 'room/coordinator') sections.push(handoff.data.handoff)
  } else {
    if (handoff?.type === 'room/coordinator' && handoff.seq > cursor) sections.push(`你现在是本房间的协调者。\n${handoff.data.handoff}`)
    if (pending?.kind === 'update') sections.push(`你的指令更新为：${pending.instructions}`)
    const changes = roomChangesSince(events, cursor, member.name)
    if (changes.length > 0) sections.push(['【房间变动】', ...changes.map(change => `- ${change}`)].join('\n'))
  }
  if (carried.length > 0) sections.push(notificationsSection(carried))
  // Reports the gate held for this member and no inbox took: they ride this round.
  const held = (state.deliveries ?? []).filter(row => row.memberId === memberId(events, member) && row.status === 'held' && row.dispatchSeq !== dispatchSeq)
  for (const row of held) sections.push(`${envelopeLine(events, row.dispatchSeq) ?? ''}\n${row.text}`.trim())
  // A message that continues this member's interrupted round (any but the
  // continue message itself and a goal's new attempt, which says so in its
  // own words): the member checks what it had done first.
  const source = dispatchSeq === undefined ? undefined : events.find(event => event.seq === dispatchSeq)
  const identity = memberId(events, member)
  if (source?.type === 'room/dispatch' && source.data.plan?.attemptId === undefined && source.data.text !== RESTART_CONTINUE_TEXT
    && (source.data.continues ?? []).some(runId => runId.endsWith(`:${identity}`))) sections.push(RESTART_CONTINUE_NOTE)
  const envelope = dispatchSeq === undefined ? undefined : envelopeLine(events, dispatchSeq)
  sections.push(envelope === undefined ? text : `${envelope}\n${text}`)
  return { prompt: sections.join('\n\n'), carried, heldCarried: held.map(row => row.dispatchSeq) }
}
