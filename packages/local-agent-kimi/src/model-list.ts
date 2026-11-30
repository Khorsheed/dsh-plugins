import { normalizeModelList, writeModelList } from '@khorsheed/dsh-local-agent'
import { readKimiModelTables, resolveKimiModelAlias } from './model-configuration.ts'
import { ensureKimiModelTables } from './provision.ts'

type Metadata = (value: string) => {
  readonly label?: string
  readonly contextSize?: number
  readonly efforts?: readonly string[]
  readonly defaultEffort?: string
} | undefined

/** Persist runnable aliases, and never expose a new default before its table exists. */
export async function writeKimiModelList(home: string, models: readonly string[], metadata?: Metadata): Promise<readonly string[]> {
  const requested = normalizeModelList(models)
  if (requested.length === 0) return writeModelList(home, [])

  const before = await readKimiModelTables(home)
  const known = new Set(before.map(table => table.key))
  const resolved = requested.map(value => resolveKimiModelAlias(value, before))
  const missing = resolved.filter(value => !known.has(value))
  await ensureKimiModelTables(home, missing, metadata)

  const tables = await readKimiModelTables(home)
  const runnable = new Set(tables.map(table => table.key))
  const canonical = requested.map(value => resolveKimiModelAlias(value, tables))
  if (canonical.some(value => !runnable.has(value))) {
    throw new Error('Kimi model configuration is unavailable; the model list was not changed')
  }
  return writeModelList(home, canonical)
}
