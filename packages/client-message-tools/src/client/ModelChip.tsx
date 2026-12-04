/**
 * Model chip for the inline editor's trailing seat: renders the edit's draft
 * provider/model/effort over the session's shared catalog. Menu choices only
 * change that draft; saving the edit submits it through the same per-session
 * ModelDirectory the composer seat and the /model popup share.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { MenuGroup, MenuSurface, observeStickyMenuGroups } from '@deepseek-ai/dsh-client-ui-primitives'
import { IconCheckOutlineMedium, IconChevronDownOutlineMedium } from './icons.tsx'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { UserMessageViewProps } from './slots.ts'
import css from './ModelChip.module.css'

type Translate = UserMessageViewProps['t']

/** Place the compact model menu within the viewport, aligned to the trigger's left edge. */
export function modelMenuLayout(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'left'>,
  viewport: Pick<DOMRect, 'width' | 'height'>,
): { left: number; width: number; maxHeight: number; top?: number; bottom?: number } {
  const width = Math.min(280, viewport.width - 24)
  const above = rect.top >= viewport.height - rect.bottom
  const available = Math.max(80, (above ? rect.top : viewport.height - rect.bottom) - 8)
  return {
    left: Math.max(12, Math.min(rect.left, viewport.width - width - 12)),
    width,
    maxHeight: Math.min(320, available),
    ...above ? { bottom: viewport.height - rect.top + 8 } : { top: rect.bottom + 8 },
  }
}

/** Props of the editor model chip: the shared catalog and the edit's draft route. */
export interface ModelChipProps {
  /** Selector hook over the session's shared model directory snapshot. */
  useModelDirectory: SnapshotSelectorHook<ModelDirectoryState>
  /** Refresh the advisory directory (fire-and-forget; errors land on the store). */
  loadModels: () => void
  /** Route the edit will submit when saved. */
  selection: ModelSelection
  /** Replace the edit's draft route without writing the session selection. */
  onSelection: (selection: ModelSelection) => void
  /** Disable changes while the edit is saving or another selection is in flight. */
  disabled?: boolean
  /** The message-tools locale seat. */
  t: Translate
}

/** The editor's model chip: trigger with the draft model/effort plus the switch menu. */
export function ModelChip({ useModelDirectory, loadModels, selection, onSelection, disabled = false, t }: ModelChipProps): ReactNode {
  const state = useModelDirectory(snapshot => snapshot)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const groupsRef = useRef<HTMLDivElement | null>(null)
  const [layout, setLayout] = useState<ReturnType<typeof modelMenuLayout> | null>(null)

  // The composer seat loads on session mount; the editor may open first, so
  // load here too (the directory dedupes in-flight generations).
  useEffect(() => { loadModels() }, [loadModels])
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      menuRef.current?.querySelector<HTMLElement>('[data-current-model="true"]')?.scrollIntoView?.({ block: 'nearest' })
    }, 0)
    return () => { clearTimeout(timer) }
  }, [open, state.groups])
  useEffect(() => {
    if (!open || groupsRef.current === null) return
    return observeStickyMenuGroups(groupsRef.current)
  }, [open, state.groups])
  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node) && !menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onScroll = (event: Event): void => {
      if (menuRef.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  const current = selection
  const currentGroup = state.groups.find(group => group.id === current.provider)
  const currentModel = currentGroup?.models.find(model => model.id === current.model)
  const reasoning = currentModel?.reasoning
  const effectiveEffort = current.reasoningEffort ?? reasoning?.defaultEffort
  const effortLabel = reasoning === undefined
    ? undefined
    : effectiveEffort === undefined
      ? t('model.providerDefault')
      : reasoning.efforts.find(level => level.id === effectiveEffort)?.name ?? effectiveEffort
  const modelLabel = currentModel?.name ?? current.model
  const busy = disabled || state.status === 'selecting'

  const submit = (next: ModelSelection): void => {
    setOpen(false)
    onSelection(next)
  }
  const chooseModel = (provider: string, modelId: string, defaultEffort: string | undefined): void => {
    if (busy || (current.provider === provider && current.model === modelId)) return
    submit({
      provider,
      model: modelId,
      ...defaultEffort === undefined ? {} : { reasoningEffort: defaultEffort },
    })
  }
  const chooseEffort = (effort: string | undefined): void => {
    if (busy || effectiveEffort === effort) return
    submit({
      provider: current.provider,
      model: current.model,
      ...effort === undefined ? {} : { reasoningEffort: effort },
    })
  }

  const toggleMenu = (): void => {
    if (open) {
      setOpen(false)
      return
    }
    const anchor = rootRef.current?.getBoundingClientRect()
    if (anchor !== undefined) setLayout(modelMenuLayout(anchor, { width: window.innerWidth, height: window.innerHeight }))
    setOpen(true)
    loadModels()
  }

  return (
    <div ref={rootRef} className={css.chip}>
      <button
        type="button"
        className={css.trigger}
        aria-label={t('model.aria', { model: modelLabel })}
        aria-haspopup="menu"
        aria-expanded={open}
        title={effortLabel === undefined ? modelLabel : `${modelLabel} · ${effortLabel}`}
        disabled={busy}
        onClick={toggleMenu}
      >
        <span className={css.triggerLabel}>{modelLabel}</span>
        {effortLabel !== undefined && <span className={css.triggerEffort}>{effortLabel}</span>}
        <IconChevronDownOutlineMedium className={open ? `${css.chevron} ${css.chevronOpen}` : css.chevron} />
      </button>
      {open && createPortal(
        <MenuSurface ref={menuRef} className={css.menu} role="menu" aria-label={t('model.menuAria')} aria-busy={state.status === 'loading'} style={layout ?? undefined}>
          <div ref={groupsRef} className={`${css.groups} scrollable`}>
            {reasoning !== undefined && (
              <MenuGroup label={t('model.effort')}>
                {[
                  ...reasoning.defaultEffort === undefined
                    ? [{ key: 'provider-default', effort: undefined as string | undefined, label: t('model.providerDefault') }]
                    : [],
                  ...reasoning.efforts.map(level => ({ key: level.id, effort: level.id as string | undefined, label: level.name })),
                ].map(level => (
                  <button
                    key={level.key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={effectiveEffort === level.effort}
                    className={css.option}
                    disabled={busy}
                    onClick={() => { chooseEffort(level.effort) }}
                  >
                    <span className={css.optionLabel}>{level.label}</span>
                    <span className={css.check}>{effectiveEffort === level.effort ? <IconCheckOutlineMedium /> : null}</span>
                  </button>
                ))}
              </MenuGroup>
            )}
            {state.groups.map(group => (
              <MenuGroup key={group.id} label={group.name}>
                {group.models.map((model) => {
                  const selected = current.provider === group.id && current.model === model.id
                  return (
                    <button
                      key={model.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      data-current-model={selected ? 'true' : undefined}
                      className={css.option}
                      title={model.name}
                      disabled={busy}
                      onClick={() => { chooseModel(group.id, model.id, model.reasoning?.defaultEffort) }}
                    >
                      <span className={css.optionLabel}>{model.name}</span>
                      <span className={css.check}>{selected ? <IconCheckOutlineMedium /> : null}</span>
                    </button>
                  )
                })}
              </MenuGroup>
            ))}
            {state.status === 'ready' && state.groups.length === 0 && (
              <div className={css.empty}>{t('model.empty')}</div>
            )}
          </div>
        </MenuSurface>,
        document.body,
      )}
    </div>
  )
}
