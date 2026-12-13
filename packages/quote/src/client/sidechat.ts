import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

const ADDRESS_PREFIX = 'dsh-resource://sidechat/session/'

export interface OfficialSideChatQuote {
  readonly sessionId: SessionId
  readonly block: string
  readonly chipLabel: string
  readonly titlePrefix: string
}

interface SideChatRemote {
  fork(request: { readonly sessionId: SessionId; readonly titlePrefix?: string }): Promise<
    | { readonly ok: true; readonly value: { readonly sessionId: SessionId } }
    | { readonly ok: false; readonly error: unknown }
  >
}

interface SessionReference {
  readonly binding: { readonly ctx: Context }
  release(): void
}

interface Sessions {
  readonly list: {
    getSnapshot(): { readonly byId: Readonly<Record<string, { readonly origin?: string } | undefined>> }
    subscribe(listener: () => void): () => void
  }
  retain(id: SessionId, options: {
    readonly source: string
    readonly facets: { readonly conversation: boolean }
    readonly connection: boolean
  }): SessionReference
}

interface SidebarRight {
  openResourceIn(sessionId: SessionId, address: string, options?: { readonly kind?: string }): void
}

interface SidebarRightTabs {
  candidates(address: string): readonly unknown[]
}

function sessionsOf(ctx: Context): Sessions | undefined {
  return ctx.get('sessions') as unknown as Sessions | undefined
}

function remoteOf(ctx: Context): SideChatRemote | undefined {
  return ctx.get('remote.sidechat') as SideChatRemote | undefined
}

function sidebarOf(ctx: Context): SidebarRight | undefined {
  return ctx.get('sidebarRight') as SidebarRight | undefined
}

function tabsOf(ctx: Context): SidebarRightTabs | undefined {
  return ctx.get('sidebarRightTabs') as SidebarRightTabs | undefined
}

/** Both halves of the official plugin must be present, not only its Remote namespace. */
export function officialSideChatAvailable(ctx: Context, sessionId: SessionId): boolean {
  const sessions = sessionsOf(ctx)
  const tabs = tabsOf(ctx)
  const origin = sessions?.list.getSnapshot().byId[sessionId]?.origin
  return remoteOf(ctx) !== undefined
    && sessions !== undefined
    && sidebarOf(ctx) !== undefined
    && tabs !== undefined
    && tabs.candidates(`${ADDRESS_PREFIX}probe`).length > 0
    && origin !== 'side'
    && origin !== 'subagent'
}

function listed(sessions: Sessions, childId: SessionId, signal?: AbortSignal): Promise<boolean> {
  if (sessions.list.getSnapshot().byId[childId] !== undefined) return Promise.resolve(true)
  if (signal?.aborted === true) return Promise.resolve(false)
  return new Promise((resolve) => {
    let unsubscribe = (): void => {}
    const finish = (ready: boolean): void => {
      unsubscribe()
      signal?.removeEventListener('abort', onAbort)
      resolve(ready)
    }
    const onAbort = (): void => { finish(false) }
    unsubscribe = sessions.list.subscribe(() => {
      if (sessions.list.getSnapshot().byId[childId] !== undefined) finish(true)
    })
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Fork through the official Host, seed our quote through the official input
 * machine, then open the official Sidechat resource. No conversation state is
 * owned here. The temporary reference is released after the Sidebar pins its own.
 */
export async function openOfficialSideChat(
  ctx: Context,
  request: OfficialSideChatQuote,
  insertQuote: (scope: Context, block: string, chipLabel: string) => boolean,
  signal?: AbortSignal,
  warn: (message: string) => void = () => {},
): Promise<boolean> {
  const aborted = (): boolean => signal?.aborted ?? false
  if (!officialSideChatAvailable(ctx, request.sessionId) || aborted()) return false
  const sessions = sessionsOf(ctx)!
  const remote = remoteOf(ctx)!
  const sidebar = sidebarOf(ctx)!
  try {
    const result = await remote.fork({ sessionId: request.sessionId, titlePrefix: request.titlePrefix })
    if (!result.ok) return false
    const childId = result.value.sessionId
    if (!await listed(sessions, childId, signal) || aborted()) return false
    const reference = sessions.retain(childId, {
      source: 'sidechat', facets: { conversation: true }, connection: false,
    })
    try {
      if (!insertQuote(reference.binding.ctx, request.block, request.chipLabel)) return false
      sidebar.openResourceIn(request.sessionId, `${ADDRESS_PREFIX}${encodeURIComponent(childId)}`, { kind: 'sidechat' })
      return true
    } finally {
      reference.release()
    }
  } catch (error) {
    warn(`quote: could not open the official side conversation: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
