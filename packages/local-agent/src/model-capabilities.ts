import type { LocalAgentModelEntry } from './types.ts'

function keysOf(entry: LocalAgentModelEntry): string[] {
  return [...new Set([entry.value, entry.resolvedModel].filter((value): value is string => typeof value === 'string' && value !== ''))]
}

/** Fill only absent reasoning metadata, preserving the execution directory's identities and richer facts. */
export function enrichMissingReasoning(
  entries: readonly LocalAgentModelEntry[],
  enrichment: readonly LocalAgentModelEntry[],
): LocalAgentModelEntry[] {
  const byModel = new Map<string, LocalAgentModelEntry>()
  for (const candidate of enrichment) {
    for (const key of keysOf(candidate)) if (!byModel.has(key)) byModel.set(key, candidate)
  }
  return entries.map(entry => {
    if (entry.reasoning !== undefined) return entry
    const candidate = keysOf(entry).flatMap(key => byModel.has(key) ? [byModel.get(key)!] : [])[0]
    if (candidate?.reasoning === undefined) return entry
    return { ...entry, reasoning: candidate.reasoning }
  })
}
