import { useEffect, useState, type ReactNode } from 'react'
import css from './AssetPanel.module.css'

export function DraftNumberInput({ value, disabled, onCommit, ariaLabel, positive = false, onInvalidChange }: {
  readonly value?: number | undefined
  readonly disabled: boolean
  readonly onCommit: (value: number) => void
  readonly ariaLabel: string
  readonly positive?: boolean | undefined
  readonly onInvalidChange?: ((invalid: boolean) => void) | undefined
}): ReactNode {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value))
  const [invalid, setInvalid] = useState(false)
  useEffect(() => { setDraft(value === undefined ? '' : String(value)); setInvalid(false); onInvalidChange?.(false) }, [value])
  const validate = (next: boolean): void => { setInvalid(next); onInvalidChange?.(next) }
  const commit = (): void => {
    const normalized = draft.trim().replaceAll(',', '')
    const next = normalized === '' ? undefined : Number(normalized)
    if (next === undefined || !Number.isFinite(next) || (positive ? next <= 0 : next < 0)) { validate(true); return }
    validate(false)
    if (next !== value) onCommit(next)
  }
  return <div className={css.numberInput}><input type="text" inputMode="decimal" autoComplete="off" value={draft} disabled={disabled} aria-label={ariaLabel} aria-invalid={invalid} placeholder="待补充" onChange={event => { setDraft(event.target.value); validate(false) }} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />{invalid && <small role="alert">{positive ? '请输入大于 0 的数值' : '请输入有效的非负数值'}</small>}</div>
}
