import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import { IconChevronDownOutlineMedium } from './icons.tsx'
import css from './SessionBindingChip.module.css'

export interface SessionBindingTarget {
  readonly id: string
  readonly title?: string | null
}

export interface SessionBindingOption {
  readonly id: string
  readonly label: string
}

export interface SessionBindingLabels {
  readonly aria: string
  readonly heading: string
  readonly unbound: string
  readonly bound: (title: string) => string
  readonly empty: string
  readonly loading: string
  readonly readFailed: string
  readonly missing: string
  readonly failed: string
  readonly unbind: string
  readonly open?: string
}

export interface SessionBindingChipProps {
  readonly sessionId: string
  readonly offered: () => boolean
  readonly subscribe: (listener: () => void) => () => void
  readonly read: () => Promise<SessionBindingTarget | null>
  readonly list: () => Promise<readonly SessionBindingOption[]>
  readonly bind: (id: string | null) => Promise<void>
  readonly open?: (id: string) => void
  readonly labels: SessionBindingLabels
}

export const SESSION_BINDING_REFRESH_MS = 30_000

export function SessionBindingChip(props: SessionBindingChipProps): ReactNode {
  const shown = useSyncExternalStore(props.subscribe, props.offered)
  return shown ? <SessionBindingMenu key={props.sessionId} {...props} /> : null
}

function SessionBindingMenu({ subscribe, read, list, bind, open: openTarget, labels }: SessionBindingChipProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<SessionBindingTarget | null>()
  const [options, setOptions] = useState<readonly SessionBindingOption[]>()
  const [readFailed, setReadFailed] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const optionsGeneration = useRef(0)
  const writing = useRef(false)
  const openRef = useRef(open)
  openRef.current = open

  const refresh = useCallback(async (): Promise<void> => {
    if (writing.current) return
    const request = ++generation.current
    try {
      const current = await read()
      if (request !== generation.current) return
      setReadFailed(false)
      setTarget(current)
    } catch {
      if (request === generation.current) setReadFailed(true)
    }
  }, [read])

  const loadOptions = useCallback(async (): Promise<void> => {
    const request = ++optionsGeneration.current
    try {
      const rows = await list()
      if (request === optionsGeneration.current) setOptions(rows)
    } catch {
      if (request === optionsGeneration.current) setOptions(previous => previous ?? [])
    }
  }, [list])

  useEffect(() => {
    const update = (): void => {
      void refresh()
      if (openRef.current) void loadOptions()
    }
    update()
    const stop = subscribe(update)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, SESSION_BINDING_REFRESH_MS)
    return () => {
      generation.current++
      optionsGeneration.current++
      stop()
      clearInterval(timer)
    }
  }, [subscribe, refresh, loadOptions])

  const unresolved = target != null && target.title === undefined && !options?.some(option => option.id === target.id)
  useEffect(() => {
    if (unresolved && !open) void loadOptions()
  }, [unresolved, open, loadOptions])

  const pick = async (id: string | null): Promise<void> => {
    if (writing.current) return
    writing.current = true
    const request = ++generation.current
    try {
      await bind(id)
    } catch {
      writing.current = false
      if (request === generation.current) setFailed(true)
      return
    }
    writing.current = false
    if (request !== generation.current) return
    setFailed(false)
    setTarget(id === null ? null : { id })
    await refresh()
  }

  const title = target == null ? undefined : target.title ?? options?.find(option => option.id === target.id)?.label
  const label = target === undefined
    ? labels[readFailed ? 'readFailed' : 'loading']
    : target === null
    ? labels.unbound
    : target.title === null
    ? labels.missing
    : title === undefined
    ? labels[options === undefined ? 'loading' : 'missing']
    : labels.bound(title)
  const items: MenuEntry[] = [
    { type: 'label', id: 'heading', text: labels.heading },
    ...options === undefined
      ? [{ id: 'loading', label: labels.loading, disabled: true }]
      : options.length === 0
      ? [{ id: 'empty', label: labels.empty, disabled: true }]
      : options.map(option => ({ id: `target:${option.id}`, label: option.label })),
    ...target == null ? [] : [
      { type: 'separator' as const, id: 'separator' },
      ...openTarget !== undefined && labels.open !== undefined ? [{ id: 'action:open', label: labels.open }] : [],
      { id: 'action:unbind', label: labels.unbind },
    ],
  ]

  return (
    <Menu
      open={open}
      portal
      dense
      items={items}
      {...target == null ? {} : { selectedId: `target:${target.id}` }}
      onSelect={id => {
        setOpen(false)
        if (id === 'action:open' && target != null) openTarget?.(target.id)
        else if (id === 'action:unbind') void pick(null)
        else if (id.startsWith('target:')) void pick(id.slice('target:'.length))
      }}
      onClose={() => { setOpen(false) }}
      anchor={(
        <button
          type="button"
          className={css.trigger}
          data-bound={target != null}
          aria-label={labels.aria}
          aria-haspopup="menu"
          aria-expanded={open}
          title={failed ? labels.failed : undefined}
          onClick={() => {
            if (target === undefined && readFailed) {
              setReadFailed(false)
              void refresh()
              return
            }
            if (!open) {
              void refresh()
              void loadOptions()
            }
            setOpen(value => !value)
          }}
        >
          <span className={css.label}>{failed ? labels.failed : label}</span>
          <IconChevronDownOutlineMedium size={12} />
        </button>
      )}
    />
  )
}
