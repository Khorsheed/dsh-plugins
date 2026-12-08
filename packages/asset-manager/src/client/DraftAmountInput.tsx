import { useEffect, useState, type ReactNode } from 'react'
import css from './AssetPanel.module.css'

export function DraftAmountInput({ value, disabled, onCommit, ariaLabel }: {
  readonly value?: number | undefined
  readonly disabled: boolean
  readonly onCommit: (value: number) => void
  readonly ariaLabel: string
}): ReactNode {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value))
  const [invalid, setInvalid] = useState(false)
  useEffect(() => { setDraft(value === undefined ? '' : String(value)); setInvalid(false) }, [value])
  const commit = (): void => {
    const next = draft.trim() === '' ? undefined : Number(draft)
    if (next === undefined || !Number.isFinite(next) || next < 0) { setInvalid(true); return }
    setInvalid(false)
    if (next !== value) onCommit(next)
  }
  return <div className={css.amountInputWrap}><input type="number" min="0" step="0.01" value={draft} disabled={disabled} aria-label={ariaLabel} aria-invalid={invalid} placeholder="待补充" onChange={event => { setDraft(event.target.value); setInvalid(false) }} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} /><small>{invalid ? '请输入非负金额' : '失焦或回车自动保存'}</small></div>
}
