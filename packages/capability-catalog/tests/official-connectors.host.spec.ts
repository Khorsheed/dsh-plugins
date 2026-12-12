import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { CapabilityCatalogService } from '../src/index.ts'
import type { OfficialConnectors } from '../src/official-connectors.ts'

function fixture() {
  const calls: { id: string; enabled: boolean; revision: string }[] = []
  const connector: OfficialConnectors = {
    async *watchServers(signal) {
      void signal
      yield { available: true as const, revision: 'rev-7', servers: [
        { id: 'row-one', name: 'official-one', state: 'on', raw: {
          serverName: 'official-one', transport: 'streamable-http',
          url: 'https://mcp.example.test/?api_key=fake',
          headers: { Authorization: ['Bearer', '${credential:demo}'].join(' ') },
        } },
        { id: 'row-two', name: 'official-two', state: 'off', raw: {
          serverName: 'official-two', transport: 'stdio', command: '/new-command',
          env: { X_API_KEY: 'fake' },
        } },
      ] }
    },
    async setServerEnabled(id, enabled, revision) { calls.push({ id, enabled, revision }) },
  }
  const ctx = new Context()
  ctx.provide('connectors', connector as never)
  const catalog = new CapabilityCatalogService(ctx, {})
  return { ctx, catalog, connector, calls }
}

describe('official Connectors discovery', () => {
  it('uses the official rows, preserves legacy credential references, and masks new secrets', async () => {
    const { ctx, catalog } = fixture()
    expect(await catalog.mcpAdd({ serverName: 'official-one', transport: 'streamable-http', url: 'https://old.example.test', headers: [['Authorization', 'Bearer secretRef:mcp.official-one.header.Authorization']], enabled: false })).toBe(true)
    const snapshot = await catalog.mcpSnapshot()
    expect(snapshot.discovery).toBe('official-connectors')
    expect(snapshot.servers.find(server => server.serverName === 'official-one')).toMatchObject({ enabled: true, headers: [['Authorization', 'Bearer ·secretRef·']] })
    expect(snapshot.servers.find(server => server.serverName === 'official-two')).toMatchObject({ command: '/new-command', enabled: false })
    expect(JSON.stringify(snapshot)).not.toContain('fake')
    expect(JSON.stringify(snapshot)).not.toContain('MCP_HEADER_abc')
    await ctx.fiber.dispose()
  })

  it('switches through the official row id and current revision', async () => {
    const { ctx, catalog, calls } = fixture()
    await catalog.mcpSetEnabled('official-one', false)
    expect(calls).toEqual([{ id: 'row-one', enabled: false, revision: 'rev-7' }])
    await ctx.fiber.dispose()
  })

  it('discovers official tools into the community grant model', async () => {
    const { ctx, catalog, connector } = fixture()
    ctx.provide('mcpManager', {
      config: { servers: { get: () => ({
        'official-one': { transport: 'streamable-http', command: '', args: [], env: {}, cwd: '', url: 'https://mcp.example.test/', headers: {}, enabled: true },
      }) } },
      list: () => [{ name: 'official-one', configured: true, status: { state: 'connected' } }],
      probe: async () => ({ ok: true, toolNames: ['ping'], closeConfirmed: true }),
      restart: async () => {},
      watch: async function *() { yield [] },
    } as never)
    const tools = await catalog.mcpDiscover('official-one')
    expect(tools).toMatchObject([{ name: 'ping', enabled: true }])
    expect((await catalog.mcpSnapshot()).tools['official-one']).toMatchObject([{ name: 'ping', enabled: true }])
    await expect(catalog.mcpSetToolEnabled('official-one', 'ping', false)).rejects.toThrow('legacy bridge')
    expect((await catalog.mcpSnapshot()).tools['official-one']).toMatchObject([{ name: 'ping', enabled: true }])
    expect(connector).toBeDefined()
    await ctx.fiber.dispose()
  })

  it('falls back only when the official capability has no usable list', async () => {
    const ctx = new Context()
    const setServerEnabled = vi.fn(async () => {})
    ctx.provide('connectors', {
      async *watchServers() { yield { available: false as const } },
      setServerEnabled,
    } as never)
    const catalog = new CapabilityCatalogService(ctx, {})
    await catalog.mcpAdd({ serverName: 'legacy', transport: 'stdio', command: '/legacy', enabled: false })
    const snapshot = await catalog.mcpSnapshot()
    expect(snapshot.discovery).toBeUndefined()
    expect(snapshot.servers).toMatchObject([{ serverName: 'legacy', command: '/legacy' }])
    await expect(catalog.mcpSetEnabled('legacy', true)).rejects.toThrow('unavailable')
    expect(setServerEnabled).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })
})
