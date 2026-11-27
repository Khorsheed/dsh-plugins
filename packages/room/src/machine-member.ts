import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { RoomMachineSource } from './types.ts'

export const workspaceProvider = 'dsh-workspace-reader'
export interface PeerTask {
  id: string
  memberId: string
  sessionId: string
  sessionTitle: string
  workspaceId: string
  provider: string
  instructions?: string
  sender: string
  recipient: string
  operation: 'invite' | 'message'
  text: string
  sentAt: number
}
interface PeerService {
  sources(): RoomMachineSource[]
  request(host: string, task: PeerTask): Promise<{ sessionId: string; reply: string }>
}
export function machineService(ctx: Context): PeerService | undefined {
  const service = ctx.get('collaborationMachineTasks') as Partial<PeerService> | undefined
  return service?.sources && service.request ? (service as PeerService) : undefined
}

/** A workspace-scoped native DSH Session. Every cold resume reinstalls the same local capabilities. */
export async function executeMachineTask(
  ctx: Context,
  peerId: string,
  workspace: { id: string; path: string; attachSession(id: SessionId): Promise<void> },
  task: PeerTask,
  read: (relativePath: string) => Promise<string>,
) {
  if (task.provider !== workspaceProvider || task.workspaceId !== workspace.id)
    throw Error('执行工作区或成员能力不匹配。')
  const binding = JSON.stringify([peerId, workspace.id, task.sessionId, task.memberId])
  const sessionId = SessionId('session-peer-' + createHash('sha256').update(binding).digest('hex'))
  const persistence = ctx.get('sessionPersistence') as { stat(id: SessionId): Promise<unknown> } | undefined
  if (!persistence) throw Error('此宿主没有持久化会话。')
  if (ctx.agents.get(sessionId)) throw Error('执行会话正在使用，请稍后重试。')
  const exists = await persistence.stat(sessionId)
  if (!exists && task.operation !== 'invite') throw Error('尚未创建此成员的执行会话。')
  const setup = async (scope: Context) => {
    scope.tools.restrict({ allow: [] })
    scope.tools.guard((exec) =>
      exec.name === 'read_workspace_text' ? undefined : '此工作区成员只能读取授权目录中的文本。',
    )
    const def = defineTool({
      name: 'read_workspace_text',
      description: 'Read a text file by path relative to the assigned workspace.',
      parameters: { path: { type: 'string', required: true, description: 'Workspace-relative path.' } },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { text: { type: 'string', required: true } },
        },
        render: (_args, value) => [{ type: 'text', text: value.text }],
      },
      execute: async (args) => ({ text: await read(args.path) }),
    })
    scope.tools.register(
      Object.assign(def, { [Symbol.for('dsh.tool.origin')]: { channel: 'plugin', owner: '@khorsheed/dsh-room' } }),
    )
  }
  const agentOptions = ctx.get('agentDefaultModel')?.currentSelection()
  if (!agentOptions?.provider || !agentOptions.model) throw Error('请先在执行宿主配置默认模型。')
  const handle = exists
    ? await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
    : await ctx.agents.create({ sessionId, meta: { cwd: workspace.path }, agentOptions, setup })
  try {
    const { agent } = handle
    await workspace.attachSession(sessionId)
    if (task.operation === 'invite') {
      if (!exists)
        (
          ctx.get('sessionTitle') as { rename(session: typeof agent.session, title: string): unknown } | undefined
        )?.rename(agent.session, task.recipient + ' · ' + task.sessionTitle)
      await ctx.sessions.flush(agent.session)
      return { sessionId, reply: '' }
    }
    const before = agent.session.snapshotEvents().at(-1)?.seq ?? -1
    agent.followup(
      createUserMessage({
        source: { kind: 'user' },
        content: [{ type: 'text', text: task.instructions ? task.instructions + '\n\n' + task.text : task.text }],
      }),
    )
    await agent.whenIdle()
    const last = agent.session.snapshotEvents().findLast((e) => e.seq > before && e.type === 'assistant/message')
    const reply =
      last?.type === 'assistant/message'
        ? last.data.message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n')
        : ''
    if (!reply.trim()) throw Error('成员没有返回文本回复，请查看执行会话。')
    return { sessionId, reply }
  } finally {
    await handle.dispose()
  }
}
