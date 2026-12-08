import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply, name } from '../src/index.ts'
import * as toolEntry from '../src/tool.ts'
import { ASSET_TOOL_NAMES } from '../src/tools.ts'

const TOOL_ORIGIN = Symbol.for('dsh.tool.origin')
const roots: string[] = []
const contexts: Context[] = []
function stateRoot(): string { const root = mkdtempSync(join(tmpdir(), 'dsh-assets-boot-')); roots.push(root); return root }
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
async function boot(config: { fetcher?: typeof fetch } = {}): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  apply(ctx, { stateRoot: stateRoot(), ...config })
  await ctx.fiber.await()
  return ctx
}
function registries(ctx: Context) {
  const registered: { name: string }[] = []
  const sections: { name: string; text: string }[] = []
  const contextsSeen: { name: string; text: () => string }[] = []
  ctx.provide('tools', { register: (definition: { name: string }) => { registered.push(definition); return () => {} } })
  ctx.provide('systemPrompt', {
    section: (section: { name: string; text: string }) => { sections.push(section); return () => {} },
    context: (context: { name: string; text: () => string }) => { contextsSeen.push(context); return () => {} },
  })
  return { registered, sections, contextsSeen }
}

describe('asset core and preset tool rows', () => {
  it('boots without optional capabilities and exposes the Remote service', async () => {
    const ctx = await boot()
    expect(name).toBe('asset-manager')
    expect(ctx.get('assetManager')).toBeDefined()
    expect(ctx.get('assetManagerRemote')).toBeDefined()
    expect(ctx.get('assetManager').dashboard().accounts).toEqual([])
  })

  it('grants all three tagged tools and prompt only through the tool row', async () => {
    expect(toolEntry.inject).toEqual(['assetManager'])
    const ctx = await boot()
    const seen = registries(ctx)
    toolEntry.apply(ctx, {})
    await ctx.fiber.await()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(seen.registered.map(definition => definition.name)).toEqual(ASSET_TOOL_NAMES)
    for (const definition of seen.registered) expect((definition as Record<symbol, unknown>)[TOOL_ORIGIN]).toEqual({ channel: 'plugin', owner: '@khorsheed/dsh-asset-manager' })
    expect(seen.sections.map(section => section.name)).toEqual(['tool:asset-manager'])
    expect(seen.sections[0]?.text).toContain('never claim an update')
    expect(seen.sections[0]?.text).toContain('Preselect concrete assetClass on any reasonable basis, even at low confidence')
    expect(seen.contextsSeen[0]?.text()).toContain('0 accounts')
  })

  it('keeps holding institution editable through the Remote face', async () => {
    const ctx = await boot()
    const core = ctx.get('assetManager')
    const created = await core.upsertDraft({ sessionId: 's1', asOf: '2026-11-18', accounts: [{ key: 'broker', name: '证券账户', totalValue: 100, valuationCurrency: 'HKD' }] })
    if (!created.ok) throw new Error(created.message)
    const updated = await ctx.get('assetManagerRemote').updateDraftAccount({ id: created.value.draft.id, key: 'broker', patch: { institution: '富途证券' } })
    expect(updated.ok && updated.value.draft.accounts[0]?.institution).toBe('富途证券')
  })

  it('refreshes FX and filters valuation through the actual Remote face without adding model tools', async () => {
    const fetcher = async (): Promise<Response> => Response.json([{ date: '2026-11-17', base: 'USD', quote: 'CNY', rate: 6.5 }])
    const ctx = await boot({ fetcher })
    const core = ctx.get('assetManager')
    const created = await core.upsertDraft({ sessionId: 's1', asOf: '2026-11-18', accounts: [{ key: 'fx', name: '美元现金', institution: '中国银行', totalValue: 100, valuationCurrency: 'USD' }] })
    if (!created.ok) throw new Error(created.message)
    const confirmed = await core.confirmDraft({ id: created.value.draft.id })
    if (!confirmed.ok) throw new Error(confirmed.message)
    const remote = ctx.get('assetManagerRemote')
    const refreshed = await remote.refreshValuation({ institution: '中国银行' })
    expect(refreshed.ok && refreshed.value.totalValue).toBe(650)
    expect(refreshed.ok && refreshed.value.fxRates[0]).toMatchObject({ pair: 'USD/CNY', rate: 6.5, asOf: '2026-11-17' })
    expect(remote.valuation({ institution: '招商银行' }).accounts).toEqual([])
    expect((await remote.quoteSettings()).providers.stocks.available).toBe(true)
    expect((await remote.saveQuoteSettings({ autoUpdate: false })).settings.autoUpdate).toBe(false)
    expect(ASSET_TOOL_NAMES).not.toContain('refreshValuation')
  })

  it('tools:none grants nothing and a missing core never throws', async () => {
    const ctx = await boot()
    const seen = registries(ctx)
    toolEntry.apply(ctx, { tools: 'none' })
    await ctx.fiber.await()
    expect([...seen.registered, ...seen.sections, ...seen.contextsSeen]).toEqual([])
    const empty = new Context()
    contexts.push(empty)
    expect(() => toolEntry.apply(empty, {})).not.toThrow()
    await empty.fiber.await()
  })
})
