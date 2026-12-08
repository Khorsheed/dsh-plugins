import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { IconChevronDownOutlineMedium, IconPlusOutlineMedium, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AssetAccountView } from '../types.ts'
import css from './AssetPanel.module.css'

export const DEFAULT_INSTITUTIONS = ['招商银行', '中国银行', '汇丰银行', '富途证券（香港）', '平安银行'] as const

function institutionKey(value: string): string {
  return value.trim().toLocaleLowerCase('zh-CN').replace(/[()（）\s]/g, '')
}

function uniqueInstitutions(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const trimmed = value.trim()
    const key = institutionKey(trimmed)
    if (trimmed === '' || seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

export function institutionSuggestions(accounts: readonly AssetAccountView[], current?: string): readonly string[] {
  return uniqueInstitutions([
    ...DEFAULT_INSTITUTIONS,
    ...accounts.flatMap(view => [view.latest.institution ?? view.account.institution ?? '']),
    ...(current === undefined ? [] : [current]),
  ])
}

export function InstitutionCombobox({ value, disabled, onChange, suggestions = DEFAULT_INSTITUTIONS, autoSave = true, ariaLabel = '输入或选择持有机构' }: {
  readonly value: string
  readonly disabled: boolean
  readonly onChange: (institution: string) => void
  readonly suggestions?: readonly string[] | undefined
  readonly autoSave?: boolean | undefined
  readonly ariaLabel?: string | undefined
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState<string | undefined>()
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const options = useMemo(() => {
    const needle = institutionKey(query)
    const candidates = uniqueInstitutions([...suggestions, ...DEFAULT_INSTITUTIONS, value])
    const matches = candidates.filter(institution => institutionKey(institution).includes(needle))
    const custom = needle !== '' && !candidates.some(institution => institutionKey(institution) === institutionKey(query)) ? [{ value: query.trim(), custom: true }] : []
    return [...custom, ...matches.map(value => ({ value, custom: false }))]
  }, [query, suggestions, value])
  useEffect(() => {
    if (!autoSave || pending === undefined) return
    if (disabled) { setStatus('saving'); return }
    if (value === pending) { setStatus('saved'); return }
    setStatus(current => current === 'saving' ? 'error' : current)
  }, [autoSave, disabled, pending, value])
  const commit = (next: string): void => {
    const institution = next.trim()
    setOpen(false)
    setQuery('')
    if (institution === '') return
    if (!autoSave) { onChange(institution); return }
    if (institution === value && pending === undefined) return
    if (institution === pending && (status === 'saving' || status === 'saved')) return
    setPending(institution)
    setStatus('saving')
    onChange(institution)
  }
  return <div className={css.institutionField}>
    <Menu
      className={css.assetSelect}
      listClassName={css.assetSelectMenu}
      open={open}
      items={options.map(option => ({ id: option.value, label: option.custom ? <span className={css.institutionCustom}><IconPlusOutlineMedium size={15} />使用「{option.value}」</span> : option.value }))}
      selectedId={value}
      onSelect={commit}
      onClose={() => { setOpen(false); setQuery('') }}
      portal
      align="start"
      minWidthFromAnchor
      maxVisibleRows={8}
      search={{ label: '搜索或输入其他机构', clearLabel: '清除搜索', value: query, onChange: setQuery, emptyMessage: '没有匹配机构，可回车使用输入值' }}
      anchor={<button type="button" role="combobox" className={css.assetSelectTrigger} aria-label={ariaLabel} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => { setOpen(value => !value); setQuery('') }}><span className={value === '' ? css.assetPlaceholder : undefined}>{value || '输入或选择持有机构'}</span><IconChevronDownOutlineMedium size={16} /></button>}
    />
    {autoSave && <div className={`${css.institutionSaveState} ${status === 'error' ? css.warningText : status === 'saved' ? css.successText : ''}`} aria-live="polite">
      {status === 'saving' ? '正在保存到草稿…' : status === 'saved' ? '已保存到草稿' : status === 'error' ? '保存未完成，请重试' : '支持自定义机构；选择后立即保存'}
    </div>}
  </div>
}
