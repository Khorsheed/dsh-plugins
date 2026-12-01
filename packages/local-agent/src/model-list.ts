/**
 * A harness's curated model list: `<scopedHome>/models.json` holds an
 * ORDERED array of model identifiers the user picked from the endpoint's
 * served catalog, plus an optional per-model default reasoning-effort map.
 * The list's FIRST entry is the harness's default model — it answers wherever
 * the plugin-config `model` key answered before (round resolution, the
 * broker's settings layer, the eval snapshot's model field), ahead of that
 * key; an absent or empty list leaves the pre-existing chain untouched
 * (settings key → the scoped config file → the CLI's own default).
 *
 * `defaultEfforts` is additive so older releases keep reading the same
 * `models` array. A missing effort follows the scoped CLI configuration and
 * then the model's advertised default. Reorders preserve the map; removals
 * prune it. One store shape serves every harness in the family (claude-code,
 * codex, kimi), keyed by scoped home alone.
 *
 * Why a file and not the settings channel: the credential form's
 * endpoint-auth.json proved the pattern — the harness owns the store, the
 * volatile row-config channel rejects writes a deployment cannot explain,
 * and the file keeps every scope free to carry its own list. The settings
 * card edits the default scope's file through the gateway's model Remotes;
 * nothing here is secret (0600 is for uniformity with the credential file,
 * not necessity).
 * @module @khorsheed/dsh-local-agent/model-list
 */

import { readFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The scoped-home model list file. */
export const MODEL_LIST_FILE = 'models.json'

export type ModelDefaultEfforts = Readonly<Record<string, string>>

interface ModelListState {
  models: readonly string[]
  defaultEfforts: ModelDefaultEfforts
}

/** Normalize one list: trimmed, blank-dropped, deduplicated keeping first occurrence. */
export function normalizeModelList(models: readonly unknown[]): string[] {
  const out: string[] = []
  for (const candidate of models) {
    if (typeof candidate !== 'string') continue
    const trimmed = candidate.trim()
    if (trimmed !== '' && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

function normalizeDefaultEfforts(value: unknown, models: readonly string[]): ModelDefaultEfforts {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const allowed = new Set(models)
  const entries = new Map<string, string>()
  for (const [candidate, rawEffort] of Object.entries(value)) {
    const model = candidate.trim()
    const effort = typeof rawEffort === 'string' ? rawEffort.trim() : ''
    if (!allowed.has(model) || effort === '' || entries.has(model)) continue
    entries.set(model, effort)
  }
  return Object.fromEntries(entries)
}

/** Fold a parsed file payload into its list and per-model preferences. */
function fold(parsed: unknown): ModelListState {
  if (Array.isArray(parsed)) return { models: normalizeModelList(parsed), defaultEfforts: {} }
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { models?: unknown }).models)) {
    return { models: [], defaultEfforts: {} }
  }
  const models = normalizeModelList((parsed as { models: unknown[] }).models)
  return { models, defaultEfforts: normalizeDefaultEfforts((parsed as { defaultEfforts?: unknown }).defaultEfforts, models) }
}

function readStateSync(homeDir: string): ModelListState {
  try {
    return fold(JSON.parse(readFileSync(join(homeDir, MODEL_LIST_FILE), 'utf8')))
  } catch {
    return { models: [], defaultEfforts: {} }
  }
}

async function readState(homeDir: string): Promise<ModelListState> {
  try {
    return fold(JSON.parse(await readFile(join(homeDir, MODEL_LIST_FILE), 'utf8')))
  } catch {
    return { models: [], defaultEfforts: {} }
  }
}

/**
 * Read the scope's model list. Absent, unreadable, or malformed content all
 * read as an empty list — the fallback chain then decides, exactly as
 * before the file existed.
 */
export async function readModelList(homeDir: string): Promise<readonly string[]> {
  return (await readState(homeDir)).models
}

/** The synchronous read used by per-round resolution after every card write. */
export function readModelListSync(homeDir: string): readonly string[] {
  return readStateSync(homeDir).models
}

export async function readModelDefaultEfforts(homeDir: string): Promise<ModelDefaultEfforts> {
  return (await readState(homeDir)).defaultEfforts
}

export function readModelDefaultEffortsSync(homeDir: string): ModelDefaultEfforts {
  return readStateSync(homeDir).defaultEfforts
}

export function readModelDefaultEffortSync(homeDir: string, model: string): string | undefined {
  const efforts = readStateSync(homeDir).defaultEfforts
  return Object.hasOwn(efforts, model) ? efforts[model] : undefined
}

/** The list's default model: its first entry, or undefined when empty. */
export function firstModelOf(models: readonly string[]): string | undefined {
  return models.length === 0 ? undefined : models[0]
}

async function writeState(homeDir: string, models: readonly unknown[], defaultEfforts: unknown): Promise<ModelListState> {
  const normalized = normalizeModelList(models)
  if (normalized.length === 0) {
    await rm(join(homeDir, MODEL_LIST_FILE), { force: true })
    return { models: [], defaultEfforts: {} }
  }
  const efforts = normalizeDefaultEfforts(defaultEfforts, normalized)
  await mkdir(homeDir, { recursive: true })
  await writeFile(join(homeDir, MODEL_LIST_FILE), JSON.stringify({
    models: normalized,
    ...Object.keys(efforts).length === 0 ? {} : { defaultEfforts: efforts },
  }, undefined, 2) + '\n', { mode: 0o600 })
  return { models: normalized, defaultEfforts: efforts }
}

/** Persist the ordered list, preserving preferences for models that remain. */
export async function writeModelList(homeDir: string, models: readonly string[]): Promise<readonly string[]> {
  const state = await writeState(homeDir, models, (await readState(homeDir)).defaultEfforts)
  return state.models
}

/** Set one listed model's default effort; undefined restores the native fallback. */
export async function writeModelDefaultEffort(homeDir: string, model: string, effort?: string): Promise<ModelDefaultEfforts> {
  const state = await readState(homeDir)
  const normalizedModel = model.trim()
  const normalizedEffort = effort?.trim() || undefined
  if (normalizedModel === '') throw new Error('A model is required')
  if (normalizedEffort !== undefined && !state.models.includes(normalizedModel)) {
    throw new Error('The model must be added to the available-models list before its default effort can be set')
  }
  const efforts = new Map(Object.entries(state.defaultEfforts))
  if (normalizedEffort === undefined) efforts.delete(normalizedModel)
  else efforts.set(normalizedModel, normalizedEffort)
  return (await writeState(homeDir, state.models, Object.fromEntries(efforts))).defaultEfforts
}
