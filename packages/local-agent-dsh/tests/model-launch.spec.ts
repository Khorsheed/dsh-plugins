import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { canInheritModelProvider, localModelLaunch, MODEL_CONFIG_ENV } from '../src/model-launch.ts'

function fixture() {
  const ctx = new Context()
  const route = { apiKeyEnv: 'KIMI_KEY', baseURL: 'https://example.com/v1', models: ['k3'], reasoning: { enabled: true } }
  let key = 'test-credential'
  const resolve = vi.fn(async (ref: string) => ref === 'KIMI_KEY' ? { value: key } : undefined)
  ctx.provide('settings', { describe: () => [{ ns: 'llm-pi-ai', value: { providers: {
    'kimi-coding': route, other: { apiKeyEnv: 'OTHER_KEY' }, oauth: {},
  } } }] })
  ctx.provide('credentials', { resolve })
  return { ctx, route, resolve, setKey: (next: string) => { key = next } }
}

describe('local DSH selected model inheritance', () => {
  it('carries the selected route and credential, without requiring DeepSeek or reading other credentials', async () => {
    const { ctx, resolve } = fixture()
    const launch = await localModelLaunch(ctx, {}, 'kimi-coding/k3')
    expect(resolve.mock.calls).toEqual([['KIMI_KEY']])
    expect(JSON.parse(launch.env[MODEL_CONFIG_ENV]!)).toEqual({ piAi: { providers: { 'kimi-coding': {
      apiKeyEnv: 'DSH_LOCAL_AGENT_MODEL_API_KEY', baseURL: 'https://example.com/v1', models: ['k3'], reasoning: { enabled: true },
    } } } })
    expect(launch.env.DSH_LOCAL_AGENT_MODEL_API_KEY).toBe('test-credential')
    expect(launch.env.DEEPSEEK_API_KEY).toBeUndefined()
    expect(launch.env[MODEL_CONFIG_ENV]).not.toContain('test-credential')
    expect(launch.env[MODEL_CONFIG_ENV]).not.toContain('OTHER_KEY')
  })

  it('detects credential and endpoint changes without exposing either in the fingerprint', async () => {
    const f = fixture()
    const first = await localModelLaunch(f.ctx, {}, 'kimi-coding/k3')
    expect((await localModelLaunch(f.ctx, {}, 'kimi-coding/k3')).fingerprint).toBe(first.fingerprint)
    f.setKey('rotated-credential')
    const rotated = await localModelLaunch(f.ctx, {}, 'kimi-coding/k3')
    expect(rotated.fingerprint).not.toBe(first.fingerprint)
    f.route.baseURL = 'https://example.org/v1'
    expect((await localModelLaunch(f.ctx, {}, 'kimi-coding/k3')).fingerprint).not.toBe(rotated.fingerprint)
    expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('does not advertise or launch unknown adapters and OAuth-only routes as transferable', async () => {
    const { ctx, resolve } = fixture()
    expect(canInheritModelProvider(ctx, 'kimi-coding')).toBe(true)
    for (const provider of ['oauth', 'unknown']) {
      expect(canInheritModelProvider(ctx, provider)).toBe(false)
      await expect(localModelLaunch(ctx, {}, `${provider}/model`)).rejects.toThrow('no inheritable API-key route')
    }
    expect(resolve).not.toHaveBeenCalled()
    await expect(localModelLaunch(ctx, {}, 'other/model')).rejects.toThrow('OTHER_KEY is unavailable')
  })

  it('preserves native DeepSeek settings and the configured credential override', async () => {
    const ctx = new Context()
    ctx.provide('settings', { describe: () => [{ ns: 'llm-deepseek', value: { apiKeyEnv: 'HOST_KEY', baseURL: 'https://example.com' } }] })
    const resolve = vi.fn(async (_ref: string) => ({ value: 'test-deepseek' }))
    ctx.provide('credentials', { resolve })
    expect(JSON.parse((await localModelLaunch(ctx, { apiKeyRef: 'OVERRIDE' }, 'deepseek-official/chat')).env[MODEL_CONFIG_ENV]!))
      .toEqual({ deepseek: { apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: 'https://example.com' } })
    await localModelLaunch(ctx, {}, 'deepseek-official/chat')
    expect(resolve.mock.calls).toEqual([['OVERRIDE'], ['HOST_KEY']])
  })

  it('forwards only an explicitly separate Messages credential and fingerprints its rotation', async () => {
    const ctx = new Context()
    ctx.provide('settings', { describe: () => [{ ns: 'llm-deepseek', value: { apiKeyEnv: 'HOST_KEY' } }] })
    let searchKey = 'messages-key'
    const resolve = vi.fn(async (ref: string) => {
      if (ref === 'HOST_KEY') return { value: 'chat-key' }
      if (ref === 'MESSAGES_KEY') return { value: searchKey }
      return undefined
    })
    ctx.provide('credentials', { resolve })
    const config = { messagesSearch: { baseURL: 'https://search.example/anthropic/v1', apiKeyEnv: 'MESSAGES_KEY' } }
    const first = await localModelLaunch(ctx, config, 'deepseek-official/chat')
    expect(first.env.MESSAGES_KEY).toBe('messages-key')
    expect(first.env.DEEPSEEK_API_KEY).toBe('chat-key')
    expect(first.env[MODEL_CONFIG_ENV]).not.toContain('messages-key')
    expect(resolve.mock.calls).toEqual([['HOST_KEY'], ['MESSAGES_KEY']])
    expect((await localModelLaunch(ctx, config, 'deepseek-official/chat')).fingerprint).toBe(first.fingerprint)
    searchKey = 'rotated-messages-key'
    expect((await localModelLaunch(ctx, config, 'deepseek-official/chat')).fingerprint).not.toBe(first.fingerprint)
  })

  it('does not resolve a second credential for default Messages search, and rejects a missing custom one', async () => {
    const ctx = new Context()
    ctx.provide('settings', { describe: () => [{ ns: 'llm-deepseek', value: { apiKeyEnv: 'HOST_KEY' } }] })
    const resolve = vi.fn(async (ref: string) => ref === 'HOST_KEY' ? { value: 'chat-key' } : undefined)
    ctx.provide('credentials', { resolve })
    await localModelLaunch(ctx, { messagesSearch: {} }, 'deepseek-official/chat')
    expect(resolve.mock.calls).toEqual([['HOST_KEY']])
    await expect(localModelLaunch(ctx, { messagesSearch: { apiKeyEnv: 'MISSING_KEY' } }, 'deepseek-official/chat'))
      .rejects.toThrow('credential MISSING_KEY is unavailable for Messages search')
  })

  it('inherits the official account route through its own request credential, never an API key', async () => {
    const ctx = new Context()
    const resolve = vi.fn()
    const resolveRequestCredential = vi.fn(async (url: string) => url === 'https://api.deepseek.com/anthropic' ? {
      headers: { 'x-dsh-auth-token': 'account-token' }, revoked: new AbortController().signal, reject: async () => {},
    } : undefined)
    ctx.provide('settings', { describe: () => [{ ns: 'llm-deepseek-account', value: { reasoningEffort: 'high' } }] })
    ctx.provide('llm', { listConfigurableProviders: () => [{ provider: 'deepseek-account', settingsNs: 'llm-deepseek-account', settingsPath: [] }] })
    ctx.provide('credentials', { resolve })
    ctx.provide('deepseekAccount', { resolveRequestCredential } as never)
    expect(canInheritModelProvider(ctx, 'deepseek-account')).toBe(true)
    const launch = await localModelLaunch(ctx, {}, 'deepseek-account/deepseek-v4-flash')
    expect(resolveRequestCredential).toHaveBeenCalledExactlyOnceWith('https://api.deepseek.com/anthropic')
    expect(JSON.parse(launch.env[MODEL_CONFIG_ENV]!)).toEqual({ deepseekAccount: {
      baseURL: 'https://api.deepseek.com/anthropic', reasoningEffort: 'high',
    } })
    expect(launch.env.DSH_LOCAL_AGENT_DEEPSEEK_ACCOUNT_TOKEN).toBe('account-token')
    expect(launch.env.DSH_LOCAL_AGENT_DEEPSEEK_ACCOUNT_ORIGIN).toBe('https://api.deepseek.com')
    expect(launch.env.DEEPSEEK_API_KEY).toBeUndefined()
    expect(launch.env[MODEL_CONFIG_ENV]).not.toContain('account-token')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('does not fall back to an API key when the account is signed out', async () => {
    const ctx = new Context()
    const resolve = vi.fn()
    ctx.provide('settings', { describe: () => [{ ns: 'llm-deepseek-account', value: { baseURL: 'https://api.deepseek.com/anthropic' } }] })
    ctx.provide('llm', { listConfigurableProviders: () => [{ provider: 'deepseek-account', settingsNs: 'llm-deepseek-account', settingsPath: [] }] })
    ctx.provide('credentials', { resolve })
    ctx.provide('deepseekAccount', { resolveRequestCredential: async () => undefined } as never)
    await expect(localModelLaunch(ctx, {}, 'deepseek-account/deepseek-v4-flash')).rejects.toThrow('sign in to DeepSeek')
    expect(resolve).not.toHaveBeenCalled()
  })
})
