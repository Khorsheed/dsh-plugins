import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { IconCheckOutlineMedium, IconChevronDownOutlineMedium, IconPlusOutlineMedium, MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './AssetPanel.module.css'

const institutions = ['招商银行', '中国银行', '汇丰银行', '富途证券（香港）', '平安银行']

export function InstitutionCombobox({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (institution: string) => void }): ReactNode {
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState(value)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [pending, setPending] = useState<string | undefined>()
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const query = draft.trim().toLocaleLowerCase('zh-CN')
  const options = useMemo(() => {
    const matches = institutions.filter(institution => institution.toLocaleLowerCase('zh-CN').includes(query))
    const custom = query !== '' && !institutions.some(institution => institution.toLocaleLowerCase('zh-CN') === query) ? [{ value: draft.trim(), custom: true }] : []
    return [...custom, ...matches.map(value => ({ value, custom: false }))]
  }, [draft, query])
  useEffect(() => { setDraft(value) }, [value])
  useEffect(() => { setActive(0) }, [query])
  useEffect(() => { setActive(current => Math.max(0, Math.min(current, options.length - 1))) }, [options.length])
  useEffect(() => {
    if (pending === undefined) return
    if (disabled) { setStatus('saving'); return }
    if (value === pending) { setStatus('saved'); setDraft(value); return }
    setStatus(current => current === 'saving' ? 'error' : current)
  }, [disabled, pending, value])
  const commit = (next: string): void => {
    const institution = next.trim()
    setOpen(false)
    if (institution === '') { setDraft(value); return }
    setDraft(institution)
    if (institution === value && pending === undefined) return
    if (institution === pending && (status === 'saving' || status === 'saved')) return
    setPending(institution)
    setStatus('saving')
    onChange(institution)
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      setActive(current => event.key === 'ArrowDown' ? Math.min(options.length - 1, current + 1) : Math.max(0, current - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      commit(open ? options[active]?.value ?? draft : draft)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(value)
      setOpen(false)
    } else if (event.key === 'Tab') {
      commit(draft)
    }
  }
  return <div className={css.institutionField}>
    <div ref={rootRef} className={css.institutionCombobox}>
      <input
        role="combobox"
        aria-label="输入或选择持有机构"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && options[active] !== undefined ? `${listId}-${active}` : undefined}
        aria-busy={status === 'saving'}
        value={draft}
        disabled={disabled}
        placeholder="输入或选择持有机构"
        onFocus={() => { setOpen(true) }}
        onChange={event => { setDraft(event.target.value); setOpen(true); setPending(undefined); setStatus('idle') }}
        onBlur={event => { if (!rootRef.current?.contains(event.relatedTarget)) { commit(draft); setOpen(false) } }}
        onKeyDown={onKeyDown}
      />
      <button type="button" className={css.institutionToggle} aria-label="打开机构候选" aria-expanded={open} disabled={disabled} tabIndex={-1} onPointerDown={event => { event.preventDefault() }} onClick={() => { setOpen(value => !value) }}><IconChevronDownOutlineMedium size={16} /></button>
      {open && <MenuSurface id={listId} role="listbox" aria-label="机构候选" className={css.institutionMenu} phase="enter">
        <div className={css.institutionMenuHeader} aria-hidden="true">{query === '' ? '常用机构' : '匹配机构'}<span>也可直接输入</span></div>
        {options.length === 0 && draft.trim() === '' && <div className={css.institutionEmpty}>输入银行、券商或平台名称</div>}
        {options.map((option, index) => <button
          type="button"
          id={`${listId}-${index}`}
          role="option"
          aria-selected={option.value === value}
          className={`${css.institutionOption} ${index === active ? css.institutionOptionActive : ''}`}
          key={`${option.custom ? 'custom' : 'suggestion'}:${option.value}`}
          tabIndex={-1}
          onPointerDown={event => { event.preventDefault() }}
          onPointerEnter={() => { setActive(index) }}
          onClick={() => { commit(option.value) }}
        >
          <span>{option.custom ? <IconPlusOutlineMedium size={15} /> : option.value === value ? <IconCheckOutlineMedium size={15} /> : null}</span>
          <b>{option.custom ? `使用「${option.value}」` : option.value}</b>
          {option.custom && <small>自定义机构</small>}
        </button>)}
        <div className={css.institutionMenuFooter} aria-hidden="true">↑↓ 选择 · Enter 保存 · Esc 取消</div>
      </MenuSurface>}
    </div>
    <div className={`${css.institutionSaveState} ${status === 'error' ? css.warningText : status === 'saved' ? css.successText : ''}`} aria-live="polite">
      {status === 'saving' ? '正在保存到草稿…' : status === 'saved' ? '已保存到草稿' : status === 'error' ? '保存未完成，请重试' : '支持自定义机构；回车或失焦保存'}
    </div>
  </div>
}
