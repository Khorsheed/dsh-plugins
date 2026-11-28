/**
 * The session header's library chip: which project — or which of its books —
 * this learning session works on. The tools default `project` / `book` to it,
 * the per-turn context names it, and the sidebar's gestures bind it too, so
 * the chip mostly SHOWS the binding; its menu changes it.
 *
 * Shown only in sessions that hold the library tools (the strict half of the
 * visibility criterion), and it re-reads the binding while visible: the coach
 * switches projects through `library_project` and nothing announces that here.
 *
 * @module @khorsheed/dsh-library/client/bind
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { LibraryBinding, LibraryBindingLabel, LibraryOutcome, LibraryProjectSummary } from '../../types.ts'
import type {} from '../locales.ts'
import { IconChevronDownOutlineMedium } from '../icons.tsx'
import css from './BindChip.module.css'
import { subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { LIBRARY_KIND } from '../definition.tsx'

/** One session's chip face (the header slot injects it per session). */
export interface LibraryBindInjected {
  offered: () => boolean
  subscribe: (listener: () => void) => () => void
  sessionId: string
  bindingLabel: () => Promise<RemoteResult<LibraryBindingLabel | null>>
  bindTarget: (binding: LibraryBinding | null) => Promise<RemoteResult<LibraryOutcome<{ binding: LibraryBinding | null }>>>
  listProjects: () => Promise<RemoteResult<{ projects: LibraryProjectSummary[] }>>
}

export interface LibraryBindChipProps extends LibraryBindInjected {
  readonly t: TranslateNS<'library'>
}

/** The slow fallback re-read of the binding (a library write in the conversation re-reads at once). */
const BIND_FALLBACK_MS = 30_000

/** A binding's menu id. */
function idOf(binding: LibraryBinding): string {
  return binding.resourceId === undefined ? `project:${binding.projectId}` : `resource:${binding.projectId}:${binding.resourceId}`
}

export function LibraryBindChip(props: LibraryBindChipProps): ReactNode {
  const shown = useSyncExternalStore(props.subscribe, props.offered)
  return shown ? <BindMenu key={props.sessionId} {...props} /> : null
}

function BindMenu({ t, bindingLabel, bindTarget, listProjects }: LibraryBindChipProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<LibraryBindingLabel | null>()
  const [projects, setProjects] = useState<readonly LibraryProjectSummary[]>()
  const [readFailed, setReadFailed] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const writing = useRef(false)

  const read = useCallback(async () => {
    if (writing.current) return
    const request = ++generation.current
    const current = await bindingLabel().catch(() => null)
    if (request !== generation.current) return
    setReadFailed(current?.ok !== true)
    if (current?.ok) setTarget(current.value)
  }, [bindingLabel])

  useEffect(() => {
    const refresh = (): void => { void read() }
    refresh()
    const stop = subscribeWrites(LIBRARY_KIND, refresh)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, BIND_FALLBACK_MS)
    return () => { generation.current++; stop(); clearInterval(timer) }
  }, [read])

  const pick = async (binding: LibraryBinding | null): Promise<void> => {
    if (writing.current) return
    writing.current = true
    const request = ++generation.current
    const result = await bindTarget(binding).catch(() => null)
    writing.current = false
    if (request !== generation.current) return
    const accepted = result?.ok && result.value.ok
    setFailed(!accepted)
    if (accepted) setTarget(binding === null ? null : undefined)
    await read()
  }

  const bound = target?.binding ?? null
  const label = target === undefined
    ? t(readFailed ? 'bind.readFailed' : 'state.loading')
    : target === null ? t('bind.unbound')
    : target.title === undefined ? t('bind.missing') : t('bind.bound', { title: target.title })
  const items: MenuEntry[] = [
    { type: 'label', id: 'heading', text: t('bind.heading') },
    ...projects === undefined
      ? [{ id: 'loading', label: t('state.loading'), disabled: true }]
      : projects.length === 0
      ? [{ id: 'empty', label: t('bind.empty'), disabled: true }]
      : projects.flatMap((entry): MenuEntry[] => [
        { id: `project:${entry.id}`, label: t('bind.wholeProject', { project: entry.name }) },
        // Only a thick entry (a book, a course) is bindable — a thin link carries no path.
        ...entry.resources.filter(entryResource => entryResource.kind === 'book' || entryResource.kind === 'course').map(entryResource => ({ id: `resource:${entry.id}:${entryResource.id}`, label: `　${entryResource.title}` })),
      ]),
    ...bound === null ? [] : [
      { type: 'separator' as const, id: 'sep' },
      { id: 'unbind', label: t('bind.unbind') },
    ],
  ]

  return (
    <Menu
      open={open}
      portal
      dense
      items={items}
      {...bound === null ? {} : { selectedId: idOf(bound) }}
      onSelect={id => {
        setOpen(false)
        if (id === 'unbind') void pick(null)
        else if (id.startsWith('project:')) void pick({ projectId: id.slice('project:'.length) })
        else if (id.startsWith('resource:')) {
          const [, projectId, resourceId] = id.split(':')
          if (projectId !== undefined && resourceId !== undefined) void pick({ projectId, resourceId })
        }
      }}
      onClose={() => { setOpen(false) }}
      anchor={(
        <button
          type="button"
          className={css.trigger}
          data-bound={bound !== null}
          aria-label={t('bind.aria')}
          aria-haspopup="menu"
          aria-expanded={open}
          title={failed ? t('bind.failed') : undefined}
          onClick={() => {
            if (target === undefined && readFailed) {
              setReadFailed(false)
              void read()
              return
            }
            if (!open) {
              void listProjects().then(result => {
                setProjects(previous => result.ok ? result.value.projects : previous ?? [])
              }).catch(() => { setProjects(previous => previous ?? []) })
            }
            setOpen(value => !value)
          }}
        >
          <span className={css.label}>
            {failed ? t('bind.failed') : label}
          </span>
          <IconChevronDownOutlineMedium size={12} />
        </button>
      )}
    />
  )
}
