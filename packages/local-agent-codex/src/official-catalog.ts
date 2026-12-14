import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { enrichMissingReasoning } from '@khorsheed/dsh-local-agent'
import type { LocalAgentModelEntry } from '@khorsheed/dsh-local-agent/types'

export function officialHomePath(value: string | undefined): string | undefined {
  const home = value?.trim()
  if (home === undefined || home === '') return undefined
  return home === '~' ? homedir() : home.startsWith('~/') ? join(homedir(), home.slice(2)) : home
}

export async function readOfficialCapabilities(homeDir: string): Promise<LocalAgentModelEntry[]> {
  try {
    const data = JSON.parse(await readFile(join(homeDir, 'models_cache.json'), 'utf8')) as {
      fetched_at?: unknown
      models?: Array<{
        slug?: unknown
        display_name?: unknown
        default_reasoning_level?: unknown
        supported_reasoning_levels?: Array<{ effort?: unknown; description?: unknown }>
      }>
    }
    const fetchedAt = typeof data.fetched_at === 'string' ? Date.parse(data.fetched_at) : undefined
    return (data.models ?? []).flatMap(model => {
      if (typeof model.slug !== 'string' || model.slug === '') return []
      const options = (model.supported_reasoning_levels ?? []).flatMap(option =>
        typeof option.effort === 'string' && option.effort !== ''
          ? [{ value: option.effort, label: option.effort, ...typeof option.description === 'string' ? { description: option.description } : {} }]
          : [])
      return [{
        value: model.slug,
        label: typeof model.display_name === 'string' && model.display_name !== '' ? model.display_name : model.slug,
        source: 'native' as const,
        reasoning: {
          options,
          ...typeof model.default_reasoning_level === 'string' ? { default: model.default_reasoning_level } : {},
          source: 'official-cache' as const,
          ...fetchedAt === undefined ? {} : { fetchedAt },
        },
      }]
    })
  } catch {
    return []
  }
}

export async function enrichWithOfficialCapabilities(entries: readonly LocalAgentModelEntry[], homeDir: string): Promise<LocalAgentModelEntry[]> {
  return enrichMissingReasoning(entries, await readOfficialCapabilities(homeDir))
}
