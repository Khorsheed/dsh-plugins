/**
 * Member bridge: a minimal standalone MCP server (stdio, newline-delimited
 * JSON-RPC) exposing member messaging and room coordination tools to the CLI
 * member that spawned it. Each call is forwarded to the host's member-channel
 * listener over the loopback socket named by `DSH_MEMBER_SOCKET`,
 * authenticated by the per-run token in `DSH_MEMBER_TOKEN`; the host's
 * receipt is the tool result verbatim.
 *
 * The process is dependency-free (node builtins only) because the CLI spawns
 * it bare: `node <this file>`, with the socket path and token in its
 * environment (written into the CLI's scoped MCP config by the provider).
 * Covers the MCP handshake subset a client needs: `initialize`,
 * `notifications/initialized`, `ping`, `tools/list`, `tools/call`. A member
 * with a mode also gets that preset's plugin tools: `tools/list` asks the
 * host for them and any other tool name is forwarded as a mode-tool call.
 *
 * The mode-tool list is never silently empty. "The member has no mode" (the
 * host answered, with no tools) lists nothing extra; "could not ask" (the
 * socket failed, the host refused, the request timed out) is retried briefly,
 * and if it still fails `tools/list` carries one placeholder,
 * {@link MODE_TOOLS_UNAVAILABLE_TOOL}, the failure goes to stderr and to the
 * host (a `report`), and the bridge keeps probing in the background with
 * backoff; on success it sends `notifications/tools/list_changed` (the server
 * declares `tools.listChanged`). A CLI that ignores the notification keeps the
 * placeholder until its process is replaced: the host remembers what this
 * process was served, and the live drivers respawn such a process at the
 * start of the member's next round (`LocalAgentRegistry.memberToolsStale`).
 * @module @khorsheed/dsh-local-agent/member-bridge
 */

import { createInterface } from 'node:readline'
import { connect } from 'node:net'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Readable, Writable } from 'node:stream'
import type { MemberRoomCommandName } from './types.ts'
import { MEMBER_BRIDGE_SOCKET_ENV, MEMBER_BRIDGE_TOKEN_ENV } from './types.ts'

/** The one tool this server exposes. */
export const MEMBER_MESSAGE_TOOL = 'member_message'

const TOOL_DESCRIPTION = [
  'Send a message to another member of this room/session group.',
  '`to` is the member name (or its dsh child session id).',
  'kind "task" (default) hands it work: in a room, its final reply is reported back to you automatically, citing the message id — do not poll.',
  'kind "notify" is an FYI and is never reported back. Pass inReplyTo (e.g. m12) when answering a message.',
  'Never sleep or poll for the result (room_read included): end your turn, the report arrives on its own.',
  'Writing "@name" in a reply reaches nobody; only this tool does.',
  'Optional note: what you will wait for before acting on the result; optional task: "new" or a task number from room_read.',
  'The receipt is returned verbatim: sent #m<id> … / pending-confirm … / busy / an error reason.',
].join(' ')

const TOOL_SCHEMA = {
  type: 'object',
  properties: {
    to: { type: 'string', description: 'The target member\'s child session id (or room-roster name).' },
    text: { type: 'string', description: 'The message text, delivered with your provenance.' },
    kind: { type: 'string', enum: ['task', 'notify'], description: 'task (default): the reply is reported back to you; notify: FYI only.' },
    inReplyTo: { type: 'string', description: 'Optional id of the message this answers, e.g. m12.' },
    note: { type: 'string', description: 'Optional: what you will wait for before acting on the result (the room uses it to decide when to hand you the report).' },
    task: { type: 'string', description: 'Optional: "new" or a task number from room_read; omit to stay in the task you are working on.' },
  },
  required: ['to', 'text'],
  additionalProperties: false,
} as const

const ROOM_TOOLS = [
  { name: 'room_plan', description: 'Manage a formal goal with stages, dependent tasks and evidence review. Read room_read for plan state and the command contract. Ordinary small work uses room_message. Workers may submit only their own current attempt.',
    inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'JSON command with action, requestId and expectedRevision; see room_read planCommands.' } }, required: ['command'], additionalProperties: false } },
  { name: 'room_read', description: 'Read your room: roster with roles, coordinator, tasks with their numbers, deliveries, recent outcomes and available harness providers. Identity comes from the host. Use it to look around, not to wait for a result.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'room_invite', description: 'Coordinator only: invite a member. When the user specifies a remote machine, pass its machineId from room_read. To assign work immediately, pass the instructions in firstTask. Its result returns to you automatically.',
    inputSchema: { type: 'object', properties: {
      machineId: { type: 'string', description: 'Optional source machine id from room_read. Omit for this host. A remote invitation creates the member in the remote Room. Use room_help with the returned roomSessionId to ask the team.' },
      provider: { type: 'string' }, name: { type: 'string' }, note: { type: 'string', description: 'What you will wait for before acting on the first task result.' }, role: { type: 'string', description: 'Short public role (≤30 chars) the other members see, e.g. 代码审查.' }, instructions: { type: 'string', description: 'Private instructions only this member reads.' },
      cwd: { type: 'string' }, model: { type: 'string' }, firstTask: { type: 'string' },
      mode: { type: 'string', description: 'The member\'s dsh mode (a host preset id, e.g. dsh-gamedev). Omit to keep this room\'s own mode; "none" for only its own CLI tools.' },
    }, required: ['provider', 'name'], additionalProperties: false } },
  { name: 'ask_user_question', description: 'Ask the human questions they answer by picking options (or typing), instead of writing the questions into your reply. '
      + 'Use it whenever you need the human to decide or fill in something before you go on: give each question 2-4 short options with a one-line description each. '
      + 'The call waits for the answer and returns {answers:[{id, selected:[labels], custom?}]}; if nobody answers it fails — then go on with your best judgement and say what you assumed. '
      + 'The room shows the questions and the answer at this point of your reply, so do not write the questions into your text before calling, and do not restate the answer after it — just go on.',
    inputSchema: { type: 'object', properties: {
      questions: { type: 'array', description: 'At most 4 questions.', items: { type: 'object', properties: {
        id: { type: 'string', description: 'Short unique id, echoed in the answer.' },
        question: { type: 'string', description: 'The full question.' },
        header: { type: 'string', description: 'Optional 2-6 word topic chip.' },
        options: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label'] } },
        multi_select: { type: 'boolean', description: 'True when several options may be picked.' },
      }, required: ['id', 'question'] } },
    }, required: ['questions'], additionalProperties: false } },
  { name: 'room_message', description: 'Send a room member a message by name (same as member_message). kind "task" (default): its reply comes back to you as a report citing the message id; kind "notify": FYI only. Do not poll.',
    inputSchema: { type: 'object', properties: { member: { type: 'string' }, text: { type: 'string' }, kind: { type: 'string', enum: ['task', 'notify'] }, inReplyTo: { type: 'string' }, note: { type: 'string', description: 'What you will wait for before acting on the result.' }, task: { type: 'string', description: '"new" or a task number; omit to stay in your current task.' } }, required: ['member', 'text'], additionalProperties: false } },
  { name: 'room_help', description: 'Ask another session outside this room for help — typically the one that built what you are stuck on. It works in its own session (a busy one queues you); '
      + 'its final answer plus a short handoff comes back to you on its own, so end your turn after asking and do not poll. Name the session by title, id or the @ mention the human wrote; '
      + 'a session that is another room goes to its coordinator, or to the member you name. The first ask of a session the human did not @ in the room waits for their approval. '
      + 'To answer its question or ask more, call again with the help id and no session.',
    inputSchema: { type: 'object', properties: {
      session: { type: 'string', description: 'The session to ask (title, id, or @ mention). Omit when continuing a thread.' },
      member: { type: 'string', description: 'Room member to address on this message. Omit to use the original thread target (the coordinator for a room-wide request).' },
      help: { type: 'string', description: 'The help id of an existing thread.' },
      text: { type: 'string', description: 'What you need, self-contained: the helper does not see this room.' },
    }, required: ['text'], additionalProperties: false } },
] as const

export async function callRoomCommand(env: MemberBridgeEnv, name: MemberRoomCommandName, args: unknown): Promise<Record<string, unknown>> {
  if (env.socket === undefined || env.token === undefined) return toolText('member channel is not configured for this run', true)
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return toolText('Room tool arguments must be an object', true)
  try {
    const outcome = await callHost(env.socket, { token: env.token, command: { name, arguments: args } })
    return toolText(outcome.ok ? outcome.receipt ?? 'accepted' : outcome.error ?? 'Room command rejected', !outcome.ok)
  } catch (error) { return toolText(`Room command unavailable: ${String(error)}`, true) }
}

/** What the bridge needs from its environment (injectable for tests). */
export interface MemberBridgeEnv {
  /** Host member-channel socket path. */
  readonly socket?: string | undefined
  /** This run's member-channel token. */
  readonly token?: string | undefined
  /** Mode-tool fetch timing (tests shrink it); see {@link MODE_TOOLS_TIMING}. */
  readonly timing?: Partial<ModeToolsTiming> | undefined
  /** Where the bridge reports problems (default: stderr; stdout is the MCP wire). */
  readonly log?: ((line: string) => void) | undefined
}

/** How the bridge fetches the member's mode tools. */
export interface ModeToolsTiming {
  /** Pauses between the attempts one `tools/list` makes before serving the placeholder. */
  readonly retryDelaysMs: readonly number[]
  /** One list request's bound (a wedged host never hangs `tools/list`). */
  readonly requestTimeoutMs: number
  /** Background probe pauses after a placeholder was served; the last one repeats. */
  readonly recoveryDelaysMs: readonly number[]
}

/** Defaults: about three seconds of retries per list, then a backoff capped at a minute. */
export const MODE_TOOLS_TIMING: ModeToolsTiming = {
  retryDelaysMs: [250, 750, 1500],
  requestTimeoutMs: 5_000,
  recoveryDelaysMs: [2_000, 5_000, 15_000, 30_000, 60_000],
}

/** The one tool a member is listed when its mode tools could not be fetched. */
export const MODE_TOOLS_UNAVAILABLE_TOOL = 'mode_tools_unavailable'

/** One mode-tool fetch: the host's list (possibly empty: no mode), or why it could not be asked. */
export type ModeToolsFetch =
  | { readonly ok: true; readonly tools: readonly Record<string, unknown>[] }
  | { readonly ok: false; readonly reason: string }

interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number
  method?: string
  params?: unknown
}

const timing = (env: MemberBridgeEnv): ModeToolsTiming => ({ ...MODE_TOOLS_TIMING, ...env.timing })

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms).unref() })

/**
 * Ask the host once for the member's mode tools. An unconfigured channel
 * (no socket/token: not a member run) has nothing to ask and lists nothing.
 * @param env - the bridge's environment.
 * @param probe - true for a background recovery probe: the CLI still holds
 *   the placeholder, so the host must not record this as a served list.
 * @returns the list, or why the host could not be asked.
 */
export async function fetchModeTools(env: MemberBridgeEnv, probe = false): Promise<ModeToolsFetch> {
  if (env.socket === undefined || env.token === undefined) return { ok: true, tools: [] }
  let outcome: { ok: boolean; tools?: unknown; error?: string }
  try {
    outcome = await callHost(env.socket, { token: env.token, modeTools: probe ? { list: true, probe: true } : { list: true } }, timing(env).requestTimeoutMs)
  } catch (error) {
    return { ok: false, reason: `member channel unreachable: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!outcome.ok) return { ok: false, reason: outcome.error ?? 'the host refused the mode-tool list' }
  if (!Array.isArray(outcome.tools)) return { ok: false, reason: 'the host answered without a tool list' }
  return { ok: true, tools: outcome.tools as Record<string, unknown>[] }
}

/** {@link fetchModeTools} with the brief retry one `tools/list` affords. */
export async function fetchModeToolsWithRetry(env: MemberBridgeEnv): Promise<ModeToolsFetch> {
  let fetched = await fetchModeTools(env)
  for (const delay of timing(env).retryDelaysMs) {
    if (fetched.ok) return fetched
    await pause(delay)
    fetched = await fetchModeTools(env)
  }
  return fetched
}

/** The member's mode tools (the preset's plugin tools), empty when it has none or the host is unreachable. */
export async function listModeTools(env: MemberBridgeEnv): Promise<readonly Record<string, unknown>[]> {
  const fetched = await fetchModeTools(env)
  return fetched.ok ? fetched.tools : []
}

/** Tell the host this process's CLI was served the placeholder (best-effort, one attempt). */
async function reportPlaceholder(env: MemberBridgeEnv, reason: string): Promise<void> {
  if (env.socket === undefined || env.token === undefined) return
  try {
    await callHost(env.socket, { token: env.token, modeTools: { report: { served: 'placeholder', reason } } }, timing(env).requestTimeoutMs)
  } catch { /* the background probe tells the host once it is reachable */ }
}

/** The placeholder listed instead of the mode tools the bridge could not fetch. */
function placeholderTool(reason: string): Record<string, unknown> {
  return {
    name: MODE_TOOLS_UNAVAILABLE_TOOL,
    description: `Your dsh mode tools (the plugin tools of your room mode) are ABSENT from this process: ${reason}. `
      + 'Calling them will not work until this member is reloaded, which happens automatically when your next round starts. '
      + 'Do not retry them and do not call another tool (room_read or any other) in their place: no other tool does their work. '
      + 'Tell the user which step you could not do and stop there. Calling this tool reports the problem to the room.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }
}

/** Run one mode tool on the host; the host's MCP result passes through. */
export async function callModeTool(env: MemberBridgeEnv, name: string, args: unknown): Promise<Record<string, unknown>> {
  if (env.socket === undefined || env.token === undefined) return toolText('member channel is not configured for this run', true)
  try {
    const outcome = await callHost(env.socket, { token: env.token, modeTools: { call: { name, arguments: args } } }) as { ok: boolean; result?: Record<string, unknown>; error?: string }
    return outcome.ok && outcome.result !== undefined ? outcome.result : toolText(outcome.error ?? `Tool ${name} failed`, true)
  } catch (error) { return toolText(`Mode tool unavailable: ${String(error)}`, true) }
}

/** One socket round trip: send the request line, read the one-line response (bounded when `timeoutMs` is given). */
function callHost(socket: string, payload: Record<string, unknown>, timeoutMs?: number): Promise<{ ok: boolean; receipt?: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const connection = connect(socket)
    if (timeoutMs !== undefined) {
      const timer = setTimeout(() => {
        connection.destroy()
        reject(new Error(`no answer within ${timeoutMs}ms`))
      }, timeoutMs)
      timer.unref()
      connection.on('close', () => { clearTimeout(timer) })
    }
    let buffer = ''
    connection.on('connect', () => {
      connection.write(`${JSON.stringify(payload)}\n`)
    })
    connection.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      connection.end()
      try {
        resolve(JSON.parse(buffer.slice(0, newline)) as { ok: boolean; receipt?: string; error?: string })
      } catch (error: unknown) {
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    connection.on('error', reject)
  })
}

/** A successful MCP tool result carrying the receipt text. */
function toolText(text: string, isError = false): Record<string, unknown> {
  return { content: [{ type: 'text', text }], isError }
}

/**
 * Handle one `member_message` tool call: forward to the host listener and map
 * the outcome to a tool result. Channel failures (missing env, unreachable
 * listener, rejected token) are tool errors; delivery verdicts are text.
 * @param env - the bridge's environment (socket, token).
 * @param args - the tool arguments (`to`, `text`).
 * @returns the MCP tool result object.
 */
export async function callMemberMessage(
  env: MemberBridgeEnv,
  args: { to?: unknown; text?: unknown; kind?: unknown; inReplyTo?: unknown; note?: unknown; task?: unknown },
): Promise<Record<string, unknown>> {
  if (env.socket === undefined || env.token === undefined) {
    return toolText('member channel is not configured for this run (missing socket/token environment)', true)
  }
  if (typeof args.to !== 'string' || typeof args.text !== 'string') {
    return toolText('member_message requires string arguments `to` and `text`', true)
  }
  try {
    const outcome = await callHost(env.socket, {
      token: env.token,
      to: args.to,
      text: args.text,
      ...args.kind === 'task' || args.kind === 'notify' ? { kind: args.kind } : {},
      ...typeof args.inReplyTo === 'string' ? { inReplyTo: args.inReplyTo } : {},
      ...typeof args.note === 'string' ? { note: args.note } : {},
      ...typeof args.task === 'string' ? { task: args.task } : {},
    })
    if (outcome.ok) return toolText(outcome.receipt ?? 'sent')
    return toolText(outcome.error ?? 'member channel rejected the message', true)
  } catch (error: unknown) {
    return toolText(`member channel unavailable: ${error instanceof Error ? error.message : String(error)}`, true)
  }
}

/**
 * Run the stdio JSON-RPC loop over the given streams (injectable for tests).
 * Unknown methods with an id get a MethodNotFound error; notifications are
 * ignored. Never throws — a malformed line is answered with a parse error and
 * the loop continues.
 * @param env - the bridge's environment.
 * @param input - the stdin side.
 * @param output - the stdout side.
 */
export function serveMemberBridge(env: MemberBridgeEnv, input: Readable, output: Writable): void {
  let closed = false
  const write = (message: Record<string, unknown>): void => {
    if (!closed) output.write(`${JSON.stringify(message)}\n`)
  }
  const log = env.log ?? ((line: string): void => { process.stderr.write(`${line}\n`) })
  /** Why the CLI currently holds the placeholder instead of the mode tools (undefined: it does not). */
  let placeholder: string | undefined
  /** The mode tools a background probe found while the CLI still held the placeholder. */
  let recovered: readonly Record<string, unknown>[] | undefined
  let probing = false
  /** Probe until the host answers, then tell the CLI its tool list changed. */
  const recover = async (): Promise<void> => {
    if (probing) return
    probing = true
    const delays = timing(env).recoveryDelaysMs
    for (let attempt = 0; !closed && placeholder !== undefined; attempt++) {
      await pause(delays[Math.min(attempt, delays.length - 1)] ?? 60_000)
      if (closed || placeholder === undefined) break
      const fetched = await fetchModeTools(env, true)
      if (!fetched.ok) continue
      recovered = fetched.tools
      log(`dsh-member-bridge: mode tools are reachable again (${fetched.tools.length}); sending notifications/tools/list_changed`)
      write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
      break
    }
    probing = false
  }
  /**
   * The placeholder's call: report again and answer a tool error the room
   * shows. Never "call them by name": a CLI rejects a tool name its list
   * lacks, so only a reload brings them back.
   */
  const placeholderCall = async (): Promise<Record<string, unknown>> => {
    const reason = placeholder ?? 'the mode-tool list failed earlier'
    log(`dsh-member-bridge: the member called ${MODE_TOOLS_UNAVAILABLE_TOOL} (${reason})`)
    await reportPlaceholder(env, reason)
    const back = recovered !== undefined ? 'The host answers again, but this process still lacks them. ' : ''
    return toolText(`Mode tools unavailable: ${reason}. ${back}Reported to the room; this member is reloaded with its mode tools when its next round starts. `
      + 'Do not retry them and do not use another tool in their place: tell the user which step you could not do and end your turn.', true)
  }
  const lines = createInterface({ input, terminal: false })
  lines.on('close', () => { closed = true })
  lines.on('line', (line) => {
    if (line.trim() === '') return
    let request: JsonRpcRequest
    try {
      request = JSON.parse(line) as JsonRpcRequest
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
      return
    }
    const id = request.id
    switch (request.method) {
      case 'initialize': {
        const params = request.params as { protocolVersion?: string } | undefined
        write({
          jsonrpc: '2.0',
          id: id ?? null,
          result: {
            protocolVersion: params?.protocolVersion ?? '2024-11-05',
            // listChanged: a recovered mode-tool list is announced (see recover()).
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'dsh-member-bridge', version: '0.1.0' },
          },
        })
        return
      }
      case 'ping':
        write({ jsonrpc: '2.0', id: id ?? null, result: {} })
        return
      case 'tools/list':
        // The member's mode tools (its preset's plugin tools) join the room set;
        // a fetch that failed even after retries lists the placeholder instead.
        void fetchModeToolsWithRetry(env).then((fetched) => {
          let modeTools: readonly Record<string, unknown>[]
          if (fetched.ok) {
            placeholder = undefined
            recovered = undefined
            modeTools = fetched.tools.filter(tool => tool['name'] !== MEMBER_MESSAGE_TOOL && tool['name'] !== MODE_TOOLS_UNAVAILABLE_TOOL && !ROOM_TOOLS.some(room => room.name === tool['name']))
          } else {
            placeholder = fetched.reason
            recovered = undefined
            log(`dsh-member-bridge: mode tools unavailable, serving ${MODE_TOOLS_UNAVAILABLE_TOOL}: ${fetched.reason}`)
            modeTools = [placeholderTool(fetched.reason)]
            void reportPlaceholder(env, fetched.reason)
            void recover()
          }
          write({
            jsonrpc: '2.0',
            id: id ?? null,
            result: {
              tools: [{
                name: MEMBER_MESSAGE_TOOL,
                description: TOOL_DESCRIPTION,
                inputSchema: TOOL_SCHEMA,
              }, ...ROOM_TOOLS, ...modeTools],
            },
          })
        })
        return
      case 'tools/call': {
        const params = request.params as { name?: string; arguments?: { to?: unknown; text?: unknown } } | undefined
        if (ROOM_TOOLS.some(tool => tool.name === params?.name)) {
          void callRoomCommand(env, params!.name as MemberRoomCommandName, params!.arguments ?? {}).then(result => write({ jsonrpc: '2.0', id: id ?? null, result }))
          return
        }
        if (params?.name === MODE_TOOLS_UNAVAILABLE_TOOL) {
          void placeholderCall().then(result => write({ jsonrpc: '2.0', id: id ?? null, result }))
          return
        }
        if (params?.name !== MEMBER_MESSAGE_TOOL) {
          if (typeof params?.name !== 'string') {
            write({ jsonrpc: '2.0', id: id ?? null, error: { code: -32602, message: 'tools/call requires a tool name' } })
            return
          }
          // Anything else is a mode tool; the host rejects names its mode lacks.
          void callModeTool(env, params.name, params.arguments ?? {}).then(result => write({ jsonrpc: '2.0', id: id ?? null, result }))
          return
        }
        void callMemberMessage(env, params.arguments ?? {}).then((result) => {
          write({ jsonrpc: '2.0', id: id ?? null, result })
        })
        return
      }
      default:
        // Notifications (no id) — e.g. notifications/initialized — get no reply.
        if (id !== undefined) {
          write({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${String(request.method)}` } })
        }
    }
  })
}

/** True when this file is the process entry (`node member-bridge.js`). */
function isMain(): boolean {
  const entry = process.argv[1]
  if (entry === undefined) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  serveMemberBridge({
    socket: process.env[MEMBER_BRIDGE_SOCKET_ENV],
    token: process.env[MEMBER_BRIDGE_TOKEN_ENV],
  }, process.stdin, process.stdout)
}
