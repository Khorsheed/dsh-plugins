import { useEffect, useRef, useState } from 'react'
import type { LocalAgentModelDirectory } from '../types.ts'
import { ModelConfigurationFields, ModelCustomInput, ModelSearchInput, type ConfigurationTranslate } from './ModelConfigurationFields.tsx'
import css from './MemberConfiguration.module.css'
import { useConfigurationMenu } from './use-configuration-menu.ts'
import { IconChevronDownOutlineMedium } from './icons.tsx'

export interface ModelDirectoryFace {
  read(refresh: boolean): Promise<LocalAgentModelDirectory | null>
  follow(signal: AbortSignal): AsyncIterable<LocalAgentModelDirectory>
}
export interface HarnessModelPickerProps {
  face: ModelDirectoryFace
  value: string
  onChange(value: string): void
  /**
   * Present = the menu also offers the model's reasoning-effort row
   * ('' = follow the harness default). Absent = the picker stays model-only
   * (settings cards' behavior).
   */
  effort?: { value: string; onChange(value: string): void } | undefined
  disabled?: boolean | undefined
  /** Select the first directory entry when empty. Disable while editing an inherited member model. */
  autoSelect?: boolean | undefined
  defaultLabel?: string | undefined
  /**
   * Present = render as form fields (anchored model and effort option menus)
   * in the host form's own classes, instead of the drill-down menu.
   */
  fields?: { field?: string | undefined; label?: string | undefined; select?: string | undefined; row?: string | undefined } | undefined
  t: ConfigurationTranslate
}

/** Discover while expanded or resolving an empty choice; settings remain caller-owned drafts. */
export function HarnessModelPicker({ face, value, onChange, effort, disabled, autoSelect = true, fields, t }: HarnessModelPickerProps) {
  const menu = useConfigurationMenu('below')
  const { setOpen } = menu
  // Form fields show the directory all the time: discovery runs as if open.
  const open = menu.open || fields !== undefined
  const [surface, setSurface] = useState<{ face: ModelDirectoryFace; directory: LocalAgentModelDirectory }>()
  const directory = surface?.face === face ? surface.directory : undefined
  const currentFace = useRef(face)
  currentFace.current = face
  const setDirectory = (directory: LocalAgentModelDirectory): void => { if (currentFace.current === face) setSurface({ face, directory }) }
  const [error, setError] = useState<string>()
  useEffect(() => {
    if (!open && value) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const follow = async (): Promise<void> => {
      try {
        for await (const result of face.follow(controller.signal)) {
          if (controller.signal.aborted) return
          setDirectory(result); setError(undefined)
        }
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error)) }
      if (!controller.signal.aborted) timer = setTimeout(() => { void follow() }, 1_000)
    }
    void follow()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [face, open, Boolean(value)])
  useEffect(() => {
    const first = directory?.entries.find(entry => !entry.hidden)
    if (autoSelect && !value && !disabled && first) onChange(first.value)
  }, [autoSelect, directory, value, disabled, onChange])
  const entry = directory?.entries.find(entry => entry.value === value)
  if (fields !== undefined) return <ModelFormFields directory={directory} error={error} value={value} onChange={onChange} effort={effort} disabled={disabled} classes={fields} t={t} />
  return <details ref={menu.root} className={`${css.root} ${css.settings}`} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary aria-label={t('configuration.model')} aria-expanded={open}><span className={css.triggerLabel}>{entry?.label ?? (value || t('configuration.choose'))}</span><IconChevronDownOutlineMedium size={14} className={css.triggerChevron} /></summary>
    {open && <div ref={menu.panel} className={css.panel} style={menu.style}>
      {error && <div role="alert">{error}</div>}
      {!directory && <span role="status">{t('loading')}</span>}
      <ModelConfigurationFields directory={directory} value={{ model: value ? { mode: 'value', value } : { mode: 'default' }, effort: effort !== undefined && effort.value !== '' ? { mode: 'value', value: effort.value } : { mode: 'default' } }}
        onChange={selection => {
          onChange(selection.model.mode === 'value' ? selection.model.value : '')
          effort?.onChange(selection.effort.mode === 'value' ? selection.effort.value : '')
          // The effort-capable menu navigates between panes instead of
          // closing on a pick (the MemberConfiguration card's behavior).
          if (effort === undefined) setOpen(false)
        }}
        showEffort={effort !== undefined} disabled={disabled} t={t} />
    </div>}
  </details>
}

interface FormOption {
  readonly value: string
  readonly label: string
  readonly description?: string | undefined
}

function FormSelect({ label, value, selectedValue = value, placeholder, options, disabled, onChange, classes, searchLabel, customInput = false, t }: {
  readonly label: string
  readonly value: string
  readonly selectedValue?: string | undefined
  readonly placeholder: string
  readonly options: readonly FormOption[]
  readonly disabled: boolean
  readonly onChange: (value: string) => void
  readonly classes: NonNullable<HarnessModelPickerProps['fields']>
  readonly searchLabel?: string | undefined
  readonly customInput?: boolean | undefined
  readonly t: ConfigurationTranslate
}) {
  const menu = useConfigurationMenu('below')
  const [query, setQuery] = useState('')
  const { setOpen } = menu
  useEffect(() => { if (disabled) setOpen(false) }, [disabled, setOpen])
  const needle = query.trim().toLowerCase()
  const shown = searchLabel === undefined || needle === '' ? options : options.filter(option => `${option.label} ${option.value}`.toLowerCase().includes(needle))
  return <label className={classes.field}>
    <span className={classes.label}>{label}</span>
    <details ref={menu.root} className={`${css.root} ${css.settings} ${css.formSelect} ${classes.select ?? ''}`} open={menu.open} onToggle={event => {
      const next = event.currentTarget.open
      if (disabled) {
        event.currentTarget.open = false
        setOpen(false)
      } else {
        setOpen(next)
        if (!next) setQuery('')
      }
    }}>
      <summary role="combobox" aria-label={label} aria-expanded={menu.open} aria-haspopup="listbox" aria-disabled={disabled}>
        <span className={css.triggerLabel}>{value || placeholder}</span>
        <IconChevronDownOutlineMedium size={14} className={css.triggerChevron} />
      </summary>
      {menu.open && <div ref={menu.panel} className={css.panel} style={menu.style}>
        {searchLabel !== undefined && <ModelSearchInput value={query} onChange={setQuery} t={t} />}
        <div className={css.candidates} role="listbox" aria-label={label}>
          {shown.map(option => <button key={option.value} type="button" role="option" aria-selected={option.value === selectedValue} onClick={() => { onChange(option.value); setOpen(false); setQuery('') }}>
            <span className={css.optionLabel}><strong>{option.label}</strong>{option.value === selectedValue && <span aria-hidden="true" className={css.check}>✓</span>}</span>
            {option.description !== undefined && <small>{option.description}</small>}
          </button>)}
          {shown.length === 0 && <span>{t('configuration.empty')}</span>}
        </div>
        {customInput === true && <ModelCustomInput onSelect={next => { onChange(next); setOpen(false); setQuery('') }} t={t} />}
      </div>}
    </details>
  </label>
}

/** The form-field face: model and effort choices in anchored menus ('' = the model's default effort). */
export function ModelFormFields({ directory, error, value, onChange, effort, disabled, classes, t }: {
  directory: LocalAgentModelDirectory | undefined
  error: string | undefined
  value: string
  onChange(value: string): void
  effort: HarnessModelPickerProps['effort']
  disabled: boolean | undefined
  classes: NonNullable<HarnessModelPickerProps['fields']>
  t: ConfigurationTranslate
}) {
  const entries = directory?.entries ?? []
  const shown = entries.filter(entry => !entry.hidden || entry.value === value)
  const modelOptions = shown.map(entry => ({ value: entry.value, label: entry.label, description: entry.resolvedModel === undefined ? entry.value : `${entry.value} → ${entry.resolvedModel}` }))
  if (directory !== undefined && value !== '' && !shown.some(entry => entry.value === value || entry.resolvedModel === value)) modelOptions.unshift({ value, label: value, description: value })
  const currentEntry = entries.find(entry => entry.value === value || entry.resolvedModel === value)
  const options = currentEntry?.reasoning?.options ?? []
  const defaultEffort = options.find(option => option.value === currentEntry?.reasoning?.default)?.label ?? currentEntry?.reasoning?.default
  const pickModel = (next: string): void => {
    onChange(next)
    const nextOptions = entries.find(entry => entry.value === next)?.reasoning?.options ?? []
    if (effort !== undefined && effort.value !== '' && !nextOptions.some(option => option.value === effort.value)) effort.onChange('')
  }
  return <div className={classes.row}>
    <div className={css.formField}>
      <FormSelect label={t('configuration.model')} value={currentEntry?.label ?? value} selectedValue={currentEntry?.value ?? value} placeholder={directory === undefined ? t('loading') : t('configuration.choose')} options={modelOptions} disabled={disabled || directory === undefined} onChange={pickModel} classes={classes} searchLabel={t('configuration.search')} customInput={directory?.customInput} t={t} />
      {error !== undefined && <span className={css.formNotice} role="alert">{error}</span>}
    </div>
    {effort !== undefined && <div className={css.formField}>
      <FormSelect label={t('configuration.effort')} value={options.find(option => option.value === effort.value)?.label ?? (effort.value === '' ? defaultEffort === undefined ? t('configuration.effortDefault') : `${t('configuration.effortDefault')}（${defaultEffort}）` : effort.value)} selectedValue={effort.value}
        placeholder={t('configuration.effortDefault')} options={[{ value: '', label: defaultEffort === undefined ? t('configuration.effortDefault') : `${t('configuration.effortDefault')}（${defaultEffort}）` }, ...options]} disabled={disabled || options.length === 0} onChange={effort.onChange} classes={classes} t={t} />
      {options.length === 0 && directory !== undefined && <small role="status">{t('configuration.effortUnknown')}</small>}
    </div>}
  </div>
}
