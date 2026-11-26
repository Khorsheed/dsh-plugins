import { useRef, useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { LocalAgentMemberConfiguration, LocalAgentModelDirectory } from '../types.ts'
import type { LocalAgentKey } from './locales.ts'
import { IconChevronLeftOutlineMedium, IconChevronRightOutlineMedium, IconCloseFillRegular, IconSearchOutlineRegular } from './icons.tsx'
import css from './MemberConfiguration.module.css'

export type ConfigurationTranslate = (key: LocalAgentKey, params?: Record<string, string>) => string

/** One search field shared by the member and form-faced model menus. */
export function ModelSearchInput({ value, onChange, t }: {
  value: string
  onChange(value: string): void
  t: ConfigurationTranslate
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className={css.searchRow}>
    <Input
      ref={input}
      className={`${css.search} ${value !== '' ? css.searchWithQuery : ''}`}
      icon={<IconSearchOutlineRegular size={16} className={css.searchIcon} />}
      type="text"
      role="searchbox"
      aria-label={t('configuration.search')}
      placeholder={t('configuration.search')}
      value={value}
      autoFocus
      onChange={event => onChange(event.target.value)}
    />
    {value !== '' && <button type="button" className={css.searchClear} aria-label={t('configuration.clearSearch')} onClick={() => { onChange(''); input.current?.focus() }}>
      <IconCloseFillRegular size={14} />
    </button>}
  </div>
}

/** A directory-free model id, offered only when the provider declares customInput. */
export function ModelCustomInput({ onSelect, t }: {
  onSelect(value: string): void
  t: ConfigurationTranslate
}) {
  const [value, setValue] = useState('')
  const submit = (): void => {
    const model = value.trim()
    if (model === '') return
    onSelect(model)
    setValue('')
  }
  return <div className={css.customModel}>
    <input aria-label={t('configuration.custom')} placeholder={t('configuration.custom')} value={value} onChange={event => setValue(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); submit() } }} />
    <button type="button" disabled={value.trim() === ''} onClick={submit}>{t('configuration.customApply')}</button>
  </div>
}

/** User choices are concrete; legacy inheritance stays a backend compatibility concern. */
export function ModelConfigurationFields({ directory, value, onChange, resolvedModel, resolvedEffort, disabled, showEffort = true, t }: {
  directory?: LocalAgentModelDirectory | undefined
  value: LocalAgentMemberConfiguration
  onChange(value: LocalAgentMemberConfiguration): void
  resolvedModel?: string | undefined
  resolvedEffort?: string | undefined
  disabled?: boolean | undefined
  showEffort?: boolean | undefined
  t: ConfigurationTranslate
}) {
  const [search, setSearch] = useState('')
  const [pane, setPane] = useState<'root' | 'model' | 'effort'>(showEffort ? 'root' : 'model')
  const entries = directory?.entries ?? []
  const model = value.model.mode === 'value' ? value.model.value : resolvedModel ?? entries.find(entry => !entry.hidden)?.value
  const entry = entries.find(entry => entry.value === model || entry.resolvedModel === model)
  const options = entry?.reasoning?.options ?? []
  const effort = value.effort.mode === 'value' ? value.effort.value : resolvedEffort ?? entry?.reasoning?.default ?? options[0]?.value
  const query = search.trim().toLowerCase()
  const candidates = entries.filter(entry => !query || `${entry.label} ${entry.value} ${entry.resolvedModel ?? ''}`.toLowerCase().includes(query))
  const selectModel = (next: string): void => {
    const reasoning = entries.find(entry => entry.value === next)?.reasoning
    const nextEffort = next === model || reasoning?.options.some(option => option.value === effort) ? effort : reasoning?.default ?? reasoning?.options[0]?.value
    onChange({ model: { mode: 'value', value: next }, effort: nextEffort === undefined ? { mode: 'default' } : { mode: 'value', value: nextEffort } })
    setPane(showEffort ? 'root' : 'model')
  }
  return <fieldset className={css.fields} disabled={disabled}>
    {pane === 'root' ? <>
      <button type="button" className={css.menuRow} onClick={() => setPane('model')}><span>{t('configuration.model')}</span>{' '}<span className={css.menuRowValue}>{entry?.label ?? model ?? t('loading')}<IconChevronRightOutlineMedium /></span></button>
      <button type="button" className={css.menuRow} disabled={options.length === 0} onClick={() => setPane('effort')}><span>{t('configuration.effort')}</span>{' '}<span className={css.menuRowValue}>{options.find(option => option.value === effort)?.label ?? effort ?? t('configuration.unavailable')}{options.length > 0 && <IconChevronRightOutlineMedium />}</span></button>
      {options.length === 0 && <small role="status">{t('configuration.effortUnknown')}</small>}
    </> : <>
      {showEffort && <button type="button" className={css.back} onClick={() => setPane('root')}><IconChevronLeftOutlineMedium />{t('configuration.back')}</button>}
      {pane === 'model' ? <>
        <ModelSearchInput value={search} onChange={setSearch} t={t} />
        <div className={css.candidates} role="listbox" aria-label={t('configuration.model')}>
          {candidates.map(candidate => <button key={candidate.value} type="button" role="option" aria-selected={candidate.value === model}
            onClick={() => selectModel(candidate.value)}><span className={css.optionLabel}><strong>{candidate.label}</strong>{candidate.value === model && <span aria-hidden="true" className={css.check}>✓</span>}</span><small>{candidate.value}{candidate.resolvedModel ? ` → ${candidate.resolvedModel}` : ''}</small></button>)}
          {candidates.length === 0 && <span>{t('configuration.empty')}</span>}
        </div>
        {directory?.customInput === true && <ModelCustomInput onSelect={selectModel} t={t} />}
      </> : <div className={css.candidates} role="listbox" aria-label={t('configuration.effort')}>
        {options.map(option => <button key={option.value} type="button" role="option" aria-selected={option.value === effort}
          onClick={() => { if (model) onChange({ model: { mode: 'value', value: model }, effort: { mode: 'value', value: option.value } }); setPane('root') }}>
          <span className={css.optionLabel}><strong>{option.label}</strong>{option.value === effort && <span aria-hidden="true" className={css.check}>✓</span>}</span>{option.description && <small>{option.description}</small>}
        </button>)}
      </div>}
    </>}
    {directory && directory.status !== 'ready' && <small role="status">{t(`configuration.directory.${directory.status}`)}</small>}
  </fieldset>
}
