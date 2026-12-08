import { useEffect, useState } from 'react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { assetPositionNativeValue } from '../analysis.ts'
import type { AssetOutcome, AssetPositionDraft } from '../types.ts'
import type { AssetPanelProps } from './contract.ts'

export async function value<T>(answer: Promise<RemoteResult<T>>): Promise<T> {
  const result = await answer
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

export async function outcome<T>(answer: Promise<RemoteResult<AssetOutcome<T>>>): Promise<T> {
  const inner = await value(answer)
  if (!inner.ok) throw new Error(inner.message)
  return inner.value
}

export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  useEffect(() => {
    let cancelled = false
    setState(previous => ({ ...previous, loading: true }))
    load().then(data => { if (!cancelled) setState({ data, loading: false }) }, error => { if (!cancelled) setState({ error: error instanceof Error ? error.message : String(error), loading: false }) })
    return () => { cancelled = true }
  }, deps)
  return state
}

export function money(value: number, currency = 'CNY'): string {
  return `${currency === 'CNY' ? '¥' : `${currency} `}${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function positionMoney(position: AssetPositionDraft, accountCurrency: string): string {
  const native = assetPositionNativeValue(position, accountCurrency)
  return native === undefined ? '—' : money(native, position.currency ?? accountCurrency)
}

export function shortDate(value: string | undefined): string { return value?.slice(0, 10) ?? '—' }
export function label(p: AssetPanelProps, key: string): string { return (p.t as unknown as (id: string) => string)(key) }
export function percent(value: number): string { return `${value.toFixed(Math.abs(value) >= 10 ? 1 : 2)}%` }
