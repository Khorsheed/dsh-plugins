import { useState, type ReactNode } from 'react'
import { IconChevronDownOutlineMedium, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AssetPanelProps } from './contract.ts'
import { label } from './format.ts'
import css from './AssetPanel.module.css'

export const currencyOptions = ['CNY', 'USD', 'GBP', 'HKD', 'EUR', 'JPY'].map(value => ({ value, label: value }))

export function assetClassOptions(p: AssetPanelProps): readonly AssetSelectOption[] {
  return (['cash', 'fixed-income', 'equity', 'mixed', 'other', 'unknown'] as const).map(value => ({ value, label: label(p, `class.${value}`) }))
}

export interface AssetSelectOption {
  readonly value: string
  readonly label: string
}

export function AssetSelect({ value, options, disabled, onChange, ariaLabel, className }: {
  readonly value: string
  readonly options: readonly AssetSelectOption[]
  readonly disabled?: boolean | undefined
  readonly onChange: (value: string) => void
  readonly ariaLabel: string
  readonly className?: string | undefined
}): ReactNode {
  const [open, setOpen] = useState(false)
  const available = options.some(option => option.value === value) || value === '' ? options : [{ value, label: value }, ...options]
  const current = available.find(option => option.value === value)
  return <Menu
    className={`${css.assetSelect} ${className ?? ''}`}
    listClassName={css.assetSelectMenu}
    open={open}
    items={available.map(option => ({ id: option.value, label: option.label }))}
    selectedId={value}
    onSelect={next => { onChange(next); setOpen(false) }}
    onClose={() => { setOpen(false) }}
    portal
    align="start"
    autoFocus
    minWidthFromAnchor
    maxVisibleRows={8}
    anchor={<button type="button" role="combobox" className={css.assetSelectTrigger} aria-label={ariaLabel} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => { setOpen(value => !value) }}><span>{current?.label ?? value}</span><IconChevronDownOutlineMedium size={16} /></button>}
  />
}
