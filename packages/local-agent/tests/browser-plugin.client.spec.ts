/**
 * ui-local-agent browser half: the browser entry's dictionary and
 * header-slot registrations against the real SlotRegistry (with fiber
 * teardown proving removal — HMR safety), the member composer, and
 * the「本机 Agent 委派」family form on the owning package or component,
 * with the harness-card registry exposed on the localAgentUi service.
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply, inject } from '../src/client/index.ts'
import { en, NS, zh } from '../src/client/locales.ts'
import type { SessionPanelActivity } from '@deepseek-ai/dsh-client-ui-session-panel/client'

/** Slot ledger reader: entry ids currently registered in the header list. */
function headerEntryIds(ctx: Context): (string | undefined)[] {
  return ctx.slots
    .entries('conversation.session.header.actions')
    .map(entry => entry.options.id)
}

/** Whether the member composer is on the conversation composer chain. */
function composerRegistered(ctx: Context): boolean {
  return ctx.slots.entries('conversation.composer').length > 0
}

/** Slot ledger reader: package or component keys owning the family form. */
function configurationKeys(ctx: Context, slot: 'plugins.bundle.config' | 'plugins.row.config'): (string | undefined)[] {
  return ctx.slots.entries(slot).map(entry => entry.options.key)
}

/**
 * Boot the browser half over a real slot tree that declares the header list
 * and the package/component configuration slots. No configForms service is
 * needed to own the form.
 */
async function bench(opts: { activities?: boolean } = {}): Promise<{
  ctx: Context
  fiber: ReturnType<Context['plugin']>
  activities: SessionPanelActivity[]
  disposeActivity: ReturnType<typeof vi.fn>
}> {
  const ctx = new Context()
  const activities: SessionPanelActivity[] = []
  const disposeActivity = vi.fn()
  await ctx.plugin(SlotRegistry).await()
  ctx.slots.register({
    name: 'root',
    children: {
      'conversation.session.header.actions': { kind: 'list', scope: 'session' },
      'conversation.composer': { kind: 'chain', scope: 'session' },
      'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
      'plugins.row.config': { kind: 'keyed', scope: 'root' },
      'conversation.session.panel.activity.icon': { kind: 'keyed', scope: 'session', inline: true },
    },
  } as never, () => null)
  const execute = vi.fn((_sessionId: string, _line: string) =>
    Promise.resolve({ ok: true, value: { commandId: 'c1', result: { kind: 'success' as const, text: '' } } }))
  const commandsRemote = { execute }
  const localAgentGateway = {
    roster: vi.fn(() => Promise.resolve({ ok: true, value: [{ name: 'kimi', displayName: 'Kimi Code' }] })),
    status: vi.fn(() => Promise.resolve({ ok: true, value: { name: 'kimi', displayName: 'Kimi Code', authenticated: false, homeDir: '/h' } })),
  }
  ctx.provide('remote', { commands: commandsRemote, localAgentGateway })
  ctx.provide('remote:commands', commandsRemote)
  ctx.provide('remote:localAgentGateway', localAgentGateway)
  ctx.provide('locale', new LocaleRuntime(ctx))
  if (opts.activities === true) {
    ctx.provide('sessionPanelActivities', {
      register: (activity: SessionPanelActivity) => {
        activities.push(activity)
        return disposeActivity
      },
    })
    ctx.provide('sessions', {
      list: {
        getSnapshot: () => ({ byId: {}, projectionsBySession: {} }),
        subscribe: () => () => {},
      },
      refreshProjections: async () => {},
    } as never)
  }
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  return { ctx, fiber, activities, disposeActivity }
}

describe('ui-local-agent browser half', () => {
  it('declares the services it binds', () => {
    expect(inject).toEqual(['slots', 'remote', 'remote:commands', 'locale'])
  })

  it('registers the member composer on the conversation chain, and fiber teardown removes it (HMR safety)', async () => {
    const { ctx, fiber } = await bench()
    expect(headerEntryIds(ctx)).not.toContain('local-agent')
    expect(composerRegistered(ctx)).toBe(true)
    await fiber.dispose()
    expect(composerRegistered(ctx)).toBe(false)
  })

  it('registers both dictionaries under its own namespace and releases them with the fiber', async () => {
    const { ctx, fiber } = await bench()
    // rc.8: the initial locale follows the browser (jsdom reports en-US);
    // pin zh explicitly instead of assuming it is the default.
    ctx.locale.setLocale('zh')
    const translate = ctx.locale.bind(NS)
    expect(translate('list.aria')).toBe(zh['list.aria'])
    ctx.locale.setLocale('en')
    expect(translate('list.aria')).toBe(en['list.aria'])

    // Withdrawn dictionaries leave the key unresolved rather than translated.
    await fiber.dispose()
    expect(translate('list.aria')).not.toBe(en['list.aria'])
  })

  it('keeps the English dictionary key-identical to the Chinese source of truth', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it('owns the family form on a direct package or a declared component, and fiber teardown removes it', async () => {
    const { ctx, fiber } = await bench()
    expect(configurationKeys(ctx, 'plugins.bundle.config')).toEqual(['@khorsheed/dsh-local-agent'])
    expect(configurationKeys(ctx, 'plugins.row.config')).toEqual([
      '@khorsheed/dsh-bundle-local-agent#local-agent',
      '@khorsheed/dsh-dev-suite#local-agent',
      '@khorsheed/dsh-eval-suite#local-agent',
      '@khorsheed/dsh-gamedev-suite#local-agent',
      '@khorsheed/dsh-video-suite#local-agent',
    ])
    await fiber.dispose()
    expect(configurationKeys(ctx, 'plugins.bundle.config')).toEqual([])
    expect(configurationKeys(ctx, 'plugins.row.config')).toEqual([])
  })

  it('registers the external-run activity when the official panel exists and releases it with the fiber', async () => {
    const { ctx, fiber, activities, disposeActivity } = await bench({ activities: true })
    expect(activities.map(activity => activity.id)).toEqual(['local-agent-runs'])
    expect(activities[0]).toMatchObject({ group: { id: 'subagents', order: 200 } })
    expect(ctx.slots.entries('conversation.session.panel.activity.icon').map(entry => entry.options.key)).toContain('local-agent-runs')
    const observed = activities[0]!.observe('root' as never)
    expect(observed.getSnapshot()).toEqual([])
    const off = observed.subscribe(() => {})
    off()
    await fiber.dispose()
    expect(disposeActivity).toHaveBeenCalledTimes(1)
    expect(ctx.slots.entries('conversation.session.panel.activity.icon')).toHaveLength(0)
  })

  it('exposes the harness-card registry on the localAgentUi service', async () => {
    const { ctx } = await bench()
    const ui = ctx.get('localAgentUi')
    expect(typeof ui?.registerHarnessCard).toBe('function')
    expect(ui?.harnessCards?.()).toEqual([])
    const unregister = ui!.registerHarnessCard!({
      name: 'codex', order: 120, locale: 'local-agent-codex', label: () => 'Codex', render: () => null,
    })
    expect(ui!.harnessCards!().map(entry => entry.name)).toEqual(['codex'])
    unregister()
    expect(ui!.harnessCards!()).toEqual([])
  })
})
