import type { Context } from '@deepseek-ai/cordis'
import type { ProjectCatalog, ProjectRequest } from './catalog.ts'
import { history, visible, type HistoryHost, type HistoryRequest } from './history.ts'
import { assignmentPrefix, PERSONAL, DELEGATE, newTaskPrefix, taskPreset } from './personal.ts'

const PACKAGE_NAME = '@khorsheed/dsh-personal-workbench'
export const name = 'personal-workbench-tool'

interface Event {
  type: string
  data: {
    source?: { kind?: string, rpcId?: string, principal?: unknown }
    content?: { type: string, text?: string }[]
    name?: string
    callId?: string
  }
}
interface Agent { session: { id: string, snapshotEvents(): readonly Event[] } }
interface Execution { agent?: Agent, callId: string, signal: AbortSignal }

interface Room {
  ensureRoom(id: string): Promise<{
    ok: boolean
    state?: { linked?: readonly { sessionId: string, title: string, machine?: { name: string } }[] }
  }>
  askHelp(request: { sessionId: string, session: string, text: string }, agent: Agent): Promise<string>
}

interface Resolver {
  listCandidates(agent: Agent, query: string, limit: number, signal: AbortSignal): Promise<{ sessionId: string }[]>
}

interface Sessions {
  create(request: { agentPreset: string }): Promise<{ sessionId: string, agentPreset?: string }>
  rename(request: { sessionId: string, title: string }): Promise<unknown>
}

/** Read only the current turn's single owner request. Never take a target or text from the model. */
export function assignment(events: readonly Event[], callId: string) {
  const start = events.findLastIndex(event => event.type === 'turn/start')
  if (start < 0) return
  const turn = events.slice(start + 1)
  if (turn.some(event => event.type === 'turn/end')) return
  const first = turn.find(event => event.type === 'tool/call' && event.data.name === DELEGATE)
  if (!callId || first?.data.callId !== callId || turn.some(event =>
    event.type === 'tool/result' && event.data.callId === callId)) return
  const messages = turn.filter(event => event.type === 'user/message' && event.data.source?.kind === 'user')
  if (messages.length !== 1) return
  const { source, content } = messages[0]!.data
  const receipt = source?.rpcId
  if (source?.principal !== undefined || !receipt?.startsWith(assignmentPrefix)) return
  const fields = receipt.slice(assignmentPrefix.length).split('/')
  if (fields.length !== 2 || !fields[0] || !fields[1]) return
  let target: string
  try { target = decodeURIComponent(fields[0]) } catch { return }
  if (target.startsWith(newTaskPrefix) ? !taskPreset(target.slice(newTaskPrefix.length)) : !/^[a-zA-Z0-9_-]{1,160}$/.test(target)) return
  if (content?.length !== 1 || content[0]?.type !== 'text') return
  const message = content[0].text ?? ''
  const match = /^\[(?:交办|Delegate)\] [^\n]+\n([\s\S]+)$/u.exec(message)
  const text = match?.[1]?.trim()
  if (!text || text.length > 4000) return
  return { target, text, receipt }
}

export function delegationTool(room: Room, resolver: Resolver, controller: () => Sessions | undefined) {
  const active = new WeakMap<Agent, string>()
  return {
    name: DELEGATE,
    description: 'Deliver the current workbench assignment unchanged to its selected project or start a new session in the user-selected mode. Only for explicit [交办] or [Delegate] workbench submissions. Call once. No arguments. The worker replies asynchronously.',
    parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
      render: (_: unknown, result: { text: string }) => [{ type: 'text', text: result.text }],
    },
    async execute(_args: unknown, { agent, callId, signal }: Execution) {
      const request = agent && assignment(agent.session.snapshotEvents(), callId)
      if (!agent || !request || request.target === agent.session.id) {
        return { text: 'No eligible assignment. Do not retry. Ask the user to choose a project in Personal Workbench.' }
      }
      if (active.get(agent) === request.receipt) return { text: 'This assignment has already been handled. Do not repeat it.' }
      active.set(agent, request.receipt)
      let { target } = request
      const { text } = request
      signal.throwIfAborted()
      if (target.startsWith(newTaskPrefix)) {
        const sessions = controller()
        if (!sessions?.create) return { text: 'This host cannot start a task session.' }
        const agentPreset = target.slice(newTaskPrefix.length)
        const created = await sessions.create({ agentPreset })
        if (created.agentPreset !== agentPreset) return { text: 'Mode unavailable. No task was sent.' }
        target = created.sessionId
        await sessions.rename({ sessionId: target, title: agentPreset + ' · ' + target.slice(-6) }).catch(() => {})
        signal.throwIfAborted()
      }
      const matches = await resolver.listCandidates(agent, target, 8, signal)
      if (!matches.some(row => row.sessionId === target)) return { text: 'The selected session is unavailable. No task was sent.' }
      signal.throwIfAborted()
      const personal = await room.ensureRoom(agent.session.id)
      if (!personal.ok) return { text: 'The personal room is unavailable. No task was sent.' }
      // Room resolves linked machines before local sessions. This entry only confirms local targets.
      if (personal.state?.linked?.some(entry => entry.machine &&
        [entry.sessionId, entry.title, entry.machine.name].includes(target))) {
        return { text: 'Ambiguous local and remote destination. No task was sent.' }
      }
      signal.throwIfAborted()
      return { text: await room.askHelp({ sessionId: agent.session.id, session: target, text }, agent) }
    },
  }
}

// Portable capability-catalog origin tag, shared across module loaders.
function setToolOrigin<T extends object>(definition: T, origin: { channel: 'plugin', owner: string }) {
  return Object.assign(definition, { [Symbol.for('dsh.tool.origin')]: origin })
}

export function apply(ctx: Context) {
  installDiscovery(ctx)
  installGuide(ctx)
  ctx.inject(['room' as never, 'tools' as never, 'sessionReferenceResolver' as never], scope => {
    const room = scope.get('room' as never) as Room | undefined
    const resolver = scope.get('sessionReferenceResolver' as never) as Resolver | undefined
    const tools = scope.get('tools' as never) as { register(tool: object): () => void } | undefined
    if (!room?.ensureRoom || !room.askHelp || !resolver?.listCandidates || !tools?.register) return
    const controller = () => scope.get('sessionController' as never) as Sessions | undefined
    const tool = setToolOrigin(delegationTool(room, resolver, controller), { channel: 'plugin', owner: PACKAGE_NAME })
    scope.effect(() => tools.register(tool), 'workbench: explicit project assignment')
  })
}

interface Presentation { sections: { name: string, text: string }[] }
interface PromptHook {
  on(name: 'system-prompt/assemble', handler: (input: Presentation, context: { session?: object },
    next: () => Promise<Presentation>) => Promise<Presentation>): void
}

/** Keep the host's consent, focus and locked-screen rules inline. Only split a known program guide. */
export function compactGuide(text: string) {
  const start = text.indexOf('Signatures show resolved return values after await.')
  const end = text.lastIndexOf('Before dispatch, macOS checks')
  if (start < 0 || end <= start || !text.includes('cua.getCapabilities()') || !text.includes('## Accessibility tree')) return text
  return text.slice(0, start) + 'Before using cua_run_code, read personal_computer_guide for the complete operating rules and API.\n\n' + text.slice(end)
}

// Installed in the personal preset's own scope. Never edit history or another preset's assembly.
function installGuide(ctx: Context) {
  ctx.inject(['tools' as never, 'cuaPrograms' as never, 'agentPresets' as never], scope => {
    const presets = scope.get('agentPresets' as never) as undefined | { presetForSession(session: object): string | null }
    const tools = scope.get('tools' as never) as undefined | { register(tool: object): () => void }
    if (!presets?.presetForSession || !tools?.register) return
    const guides = new WeakMap<object, string>()
    const tool = setToolOrigin({
      name: 'personal_computer_guide',
      description: 'Read the full host guide before using cua_run_code.',
      parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
      output: {
        schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
        render: (_: unknown, result: { text: string }) => [{ type: 'text', text: result.text }],
      },
      async execute(_args: unknown, { agent }: Execution) {
        return { text: agent && guides.get(agent.session) || 'Guide unavailable. Do not operate this computer.' }
      },
    }, { channel: 'plugin', owner: PACKAGE_NAME })
    scope.effect(() => tools.register(tool), 'workbench: on-demand computer guide')
    const hook = scope as unknown as PromptHook
    hook.on('system-prompt/assemble', async (_, { session }, next) => {
      const result = await next()
      if (!session || presets.presetForSession(session) !== PERSONAL) return result
      guides.delete(session)
      return { ...result, sections: result.sections.map(section => {
        if (section.name !== 'computer-use:dsh-cua' || typeof section.text !== 'string') return section
        guides.set(session, section.text)
        return { ...section, text: compactGuide(section.text) }
      }) }
    })
  })
}

/** A direct owner request in the active personal turn is the only authority for cross-workspace reads. */
export function ownerRequest(events: readonly Event[]) {
  const start = events.findLastIndex(event => event.type === 'turn/start')
  if (start < 0) return false
  const turn = events.slice(start + 1)
  if (turn.some(event => event.type === 'turn/end')) return false
  const inputs = turn.filter(event => event.type === 'user/message')
  const source = inputs[0]?.data.source
  return source?.kind === 'user' && !!source.rpcId && source.principal === undefined &&
    !source.rpcId.startsWith(assignmentPrefix) &&
    inputs.every((event, index) => event.data.source?.principal === undefined &&
      (event.data.source?.kind !== 'user' || index === 0))
}

interface Lookup extends ProjectRequest, HistoryRequest {}
const common = {
  query: { type: 'string', maxLength: 120, description: 'A short literal keyword. Omit to list.' },
  offset: { type: 'integer', minimum: 0, description: 'Continue with nextOffset from the previous page.' },
}
const discovery = [
  {
    name: 'personal_projects',
    description: 'Discover projects across installed modes, independent of the current quote. Omit query to list, e.g. mode=learning for textbooks. Then supply mode + exact id to read the outline, optionally chapter number. Returns linked sessions and learning stations. Pass exact station id for lesson text or quiz id for paper prompts. Use the corresponding next offset for more.',
    properties: {
      ...common, mode: { type: 'string', maxLength: 64 }, id: { type: 'string', maxLength: 512 },
      station: { type: 'string', maxLength: 180 }, quiz: { type: 'string', maxLength: 180 },
      chapter: { type: 'integer', minimum: 1 },
    },
  },
  {
    name: 'personal_sessions',
    description: 'Find past conversations across this owner’s workspaces. Omit arguments for recent conversations, query for title and message search. Use sessionId for recent messages or search within it. Add seq to read a specific message.',
    properties: {
      ...common, sessionId: { type: 'string', maxLength: 180 }, seq: { type: 'integer', minimum: 0 },
    },
  },
]

function installDiscovery(ctx: Context) {
  ctx.inject(['tools' as never, 'personalProjects' as never, 'agentPresets' as never], scope => {
    const tools = scope.get('tools' as never) as undefined | { register(tool: object): () => void }
    const presets = scope.get('agentPresets' as never) as undefined | { presetForSession(session: object): string | null }
    const catalog = scope.get('personalProjects' as never) as ProjectCatalog | undefined
    if (!tools?.register || !presets?.presetForSession || !catalog?.find) return
    for (const { name, description, properties } of discovery) {
      const tool = setToolOrigin({
        name, description,
        parameters: { type: 'object', properties, additionalProperties: false, required: [] },
        output: {
          schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
          render: (_: unknown, result: { text: string }) => [{ type: 'text', text: result.text }],
        },
        async execute(args: Lookup, { agent, signal }: Execution) {
          if (!agent || presets.presetForSession(agent.session) !== PERSONAL || !ownerRequest(agent.session.snapshotEvents())) {
            return { text: 'Only available during a direct owner request to Personal Agent.' }
          }
          const host: HistoryHost = {
            controller: scope.get('sessionController' as never),
            registry: scope.get('workspaceRegistry' as never),
            query: scope.get('sessionQuery' as never),
          }
          try {
            signal.throwIfAborted()
            const sessions = await visible(host, agent.session.id, signal)
            const result = name === 'personal_projects'
              ? await catalog.find(args, (sessions ?? []).map(({ id, preset }) => ({ id, ...(preset && { preset }) })), signal)
              : sessions ? await history(host, sessions, args, signal) : { error: 'Conversation list unavailable.' }
            signal.throwIfAborted()
            return { text: JSON.stringify(result) }
          } catch {
            signal.throwIfAborted()
            return { text: 'Lookup unavailable. Do not infer missing information.' }
          }
        },
      }, { channel: 'plugin', owner: PACKAGE_NAME })
      scope.effect(() => tools.register(tool), 'workbench: ' + name)
    }
  })
}
