import type { Context } from '@deepseek-ai/cordis'
import type { CatalogMcpServerConfig } from './types.ts'
import { maskConfig, parseServerEntry } from './mcps.ts'

interface ServerRow {
  readonly id: string
  readonly name: string
  readonly state: 'on' | 'off' | 'failed'
  readonly raw?: Record<string, unknown>
}

type ServerList = { readonly available: false } | {
  readonly available: true
  readonly revision: string
  readonly servers: readonly ServerRow[]
}

export interface OfficialConnectors {
  watchServers(signal: AbortSignal): AsyncIterable<ServerList>
  setServerEnabled(id: string, enabled: boolean, revision: string): Promise<void>
}

export interface OfficialMcpList {
  readonly revision: string
  readonly servers: readonly CatalogMcpServerConfig[]
}

export function officialConnectors(ctx: Context): OfficialConnectors | undefined {
  return ctx.get('connectors' as never) as OfficialConnectors | undefined
}

function safeUrl(value: string, serverName: string): string {
  const references = value.replace(/\$\{credential:([^}]+)\}/g, 'secretRef:$1')
  try {
    const url = new URL(references)
    if (url.password !== '') url.password = '·secretRef·'
    for (const key of url.searchParams.keys()) {
      if (/(KEY|TOKEN|SECRET|PASSWORD|API_KEY|ACCESS?_?KEY|AUTH)/i.test(key)) url.searchParams.set(key, `mcp.${serverName}.query.${key}`)
    }
    return url.toString()
  } catch {
    return references
  }
}

function inheritSecrets(config: CatalogMcpServerConfig, previous: CatalogMcpServerConfig | undefined): CatalogMcpServerConfig {
  if (previous === undefined) return config
  const previousUrl = previous.url
  const previousEnv = new Map(previous.env ?? [])
  const previousHeaders = new Map(previous.headers ?? [])
  return {
    ...config,
    ...previousUrl?.includes('secretRef:') === true && (config.url?.includes('${credential:') === true || config.url?.includes('secretRef:') === true) ? { url: previousUrl } : {},
    ...config.env === undefined ? {} : { env: config.env.map(([key, value]) => [key, previousEnv.get(key)?.includes('secretRef:') === true && value.includes('${credential:') || value.includes('secretRef:') ? previousEnv.get(key)! : value] as [string, string]) },
    ...config.headers === undefined ? {} : { headers: config.headers.map(([key, value]) => [key, previousHeaders.get(key)?.includes('secretRef:') === true && value.includes('${credential:') || value.includes('secretRef:') ? previousHeaders.get(key)! : value] as [string, string]) },
  }
}

/** Take one complete official list and close its watcher; a revision never comes from a stale community copy. */
export async function readOfficialMcpList(connectors: OfficialConnectors, previous: readonly CatalogMcpServerConfig[]): Promise<OfficialMcpList | undefined> {
  const controller = new AbortController()
  const timeout = setTimeout(() => { controller.abort() }, 5_000)
  timeout.unref()
  const iterator = connectors.watchServers(controller.signal)[Symbol.asyncIterator]()
  try {
    const first = await iterator.next()
    if (first.done || !first.value.available) return undefined
    const byName = new Map(previous.map(server => [server.serverName, server]))
    return {
      revision: first.value.revision,
      servers: first.value.servers.map((row): CatalogMcpServerConfig => {
        const previous = byName.get(row.name)
        if (row.raw === undefined && previous !== undefined) return { ...previous, enabled: row.state !== 'off' }
        const raw = row.raw ?? {}
        const config = parseServerEntry(row.name, { ...raw, ...typeof raw.url === 'string' ? { url: safeUrl(raw.url, row.name) } : {} }).config
        return maskConfig({ ...inheritSecrets(config, previous), enabled: row.state !== 'off' })
      }),
    }
  } finally {
    clearTimeout(timeout)
    controller.abort()
    await iterator.return?.()
  }
}

/** Use the official revision-checked switch, never a legacy write after the official list is unavailable. */
export async function setOfficialMcpEnabled(connectors: OfficialConnectors, serverName: string, enabled: boolean): Promise<void> {
  const controller = new AbortController()
  const iterator = connectors.watchServers(controller.signal)[Symbol.asyncIterator]()
  try {
    const first = await iterator.next()
    if (first.done || !first.value.available) throw new Error('official MCP server list is unavailable')
    const row = first.value.servers.find(server => server.name === serverName)
    if (row === undefined) throw new Error(`unknown official MCP server: ${serverName}`)
    await connectors.setServerEnabled(row.id, enabled, first.value.revision)
  } finally {
    controller.abort()
    await iterator.return?.()
  }
}
