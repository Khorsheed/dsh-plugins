import { describe, expect, it } from 'vitest'
import { enrichMissingReasoning } from '../src/model-capabilities.ts'

const reasoning = { options: [{ value: 'medium', label: 'medium' }], default: 'medium', source: 'official-cache' as const }

describe('enrichMissingReasoning', () => {
  it('fills only missing capabilities and matches runnable aliases and resolved models', () => {
    expect(enrichMissingReasoning([
      { value: 'alias', label: 'alias', resolvedModel: 'canonical', source: 'configuration' },
      { value: 'existing', label: 'existing', source: 'native', reasoning: { options: [{ value: 'low', label: 'low' }] } },
      { value: 'unknown', label: 'unknown', source: 'native' },
    ], [
      { value: 'canonical', label: 'Canonical', source: 'native', reasoning },
    ])).toEqual([
      { value: 'alias', label: 'alias', resolvedModel: 'canonical', source: 'configuration', reasoning },
      { value: 'existing', label: 'existing', source: 'native', reasoning: { options: [{ value: 'low', label: 'low' }] } },
      { value: 'unknown', label: 'unknown', source: 'native' },
    ])
  })

  it('never replaces an explicitly advertised empty option set', () => {
    const empty = { options: [] as const }
    expect(enrichMissingReasoning([{ value: 'm', label: 'm', source: 'native', reasoning: empty }], [
      { value: 'm', label: 'm', source: 'native', reasoning },
    ])).toEqual([{ value: 'm', label: 'm', source: 'native', reasoning: empty }])
  })
})
