/** The host queue dock's text-only presentation, shared by native inbox rows and room deliveries. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconCloseOutlineRegular,
  IconEditOutlineRegular, IconQueueOutlineRegular, IconSendOutlineRegular, IconTrashOutlineRegular,
} from './icons.tsx'
import { InlineEditor, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { RoomComposerProps } from './slots.ts'
import css from './RoomQueueStrip.module.css'

export type RoomQueueAction =
  | { readonly kind: 'edit'; readonly text: string }
  | { readonly kind: 'remove' }
  | { readonly kind: 'steer' }

export interface RoomQueueItem {
  readonly id: string
  /** The original message text, including its leading @ mentions. */
  readonly preview: string
  /** Text-only rows can be edited; attachments stay out of this presentation. */
  readonly editable?: boolean
  readonly canSteer?: boolean
  readonly steerHint?: string
  /** Apply one operation; resolves to an inline failure or undefined on success. */
  readonly update?: ((action: RoomQueueAction) => Promise<string | undefined>) | undefined
}

export interface RoomQueueStripProps {
  readonly items: readonly RoomQueueItem[]
  readonly t: RoomComposerProps['t']
}

export function RoomQueueStrip({ items, t }: RoomQueueStripProps): ReactNode {
  const [collapsed, setCollapsed] = useState(true)
  const [editing, setEditing] = useState<{ readonly id: string; readonly text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const listId = useId()

  useEffect(() => {
    if (editing !== null && !items.some(item => item.id === editing.id)) setEditing(null)
  }, [editing, items])

  if (items.length === 0) return null
  const expanded = items.length === 1 || !collapsed || editing !== null || busy !== null

  const apply = async (item: RoomQueueItem, action: RoomQueueAction): Promise<boolean> => {
    if (item.update === undefined || busy !== null) return false
    setBusy(item.id)
    setFailure(null)
    try {
      const error = await item.update(action)
      if (error !== undefined) {
        setFailure(error)
        return false
      }
      return true
    } finally {
      setBusy(current => current === item.id ? null : current)
    }
  }

  const save = async (): Promise<void> => {
    const item = items.find(row => row.id === editing?.id)
    if (item === undefined || editing === null || editing.text.trim() === '') return
    if (await apply(item, { kind: 'edit', text: editing.text })) setEditing(null)
  }

  return (
    <div className={css.root} data-testid="room-queue-strip">
      {items.length > 1 && (
        <button
          type="button"
          className={css.header}
          aria-controls={listId}
          aria-expanded={expanded}
          disabled={editing !== null || busy !== null}
          onClick={() => { setCollapsed(value => !value) }}
        >
          <span className={css.lead} aria-hidden><IconQueueOutlineRegular size={16} /></span>
          <span className={css.count}>{t('queue.count', { n: items.length })}</span>
          <span className={css.chevron} aria-hidden>
            {expanded ? <IconChevronDownOutlineRegular size={16} /> : <IconChevronUpOutlineRegular size={16} />}
          </span>
        </button>
      )}
      {failure !== null && <div className={css.failure} role="alert">{failure}</div>}
      <ul id={listId} className={css.list} hidden={!expanded}>
        {expanded && items.map(item => {
          const isEditing = editing?.id === item.id
          const disabled = busy !== null
          return (
            <li key={item.id} className={css.row}>
              {items.length === 1 && <span className={css.lead} aria-hidden><IconQueueOutlineRegular size={16} /></span>}
              {isEditing
                ? <InlineEditor
                    value={editing.text}
                    label={t('queue.edit')}
                    onChange={text => { setEditing({ id: item.id, text }) }}
                    onSave={() => { void save() }}
                    onCancel={() => { setEditing(null) }}
                  />
                : <span className={css.preview} title={item.preview}>{item.preview}</span>}
              <div className={css.actions}>
                {isEditing
                  ? <>
                      <Tooltip portal label={t('queue.save')} side="bottom" delayMs={500}>
                        <button type="button" className={css.action} aria-label={t('queue.save')} disabled={disabled || editing.text.trim() === ''} onClick={() => { void save() }}>
                          <IconCheckOutlineRegular size={16} />
                        </button>
                      </Tooltip>
                      <Tooltip portal label={t('queue.cancelEdit')} side="bottom" delayMs={500}>
                        <button type="button" className={css.action} aria-label={t('queue.cancelEdit')} disabled={disabled} onClick={() => { setEditing(null) }}>
                          <IconCloseOutlineRegular size={16} />
                        </button>
                      </Tooltip>
                    </>
                  : <>
                      <Tooltip portal label={t('queue.edit')} side="bottom" delayMs={500}>
                        <button
                          type="button"
                          className={css.action}
                          aria-label={t('queue.edit')}
                          title={item.editable === false ? t('queue.edit.unsupported') : undefined}
                          disabled={disabled || item.update === undefined || item.editable === false}
                          onClick={() => { setFailure(null); setEditing({ id: item.id, text: item.preview }) }}
                        >
                          <IconEditOutlineRegular size={16} />
                        </button>
                      </Tooltip>
                      <Tooltip portal label={t('queue.remove')} side="bottom" delayMs={500}>
                        <button
                          type="button"
                          className={css.action}
                          aria-label={t('queue.remove')}
                          disabled={disabled || item.update === undefined}
                          onClick={() => { void apply(item, { kind: 'remove' }) }}
                        >
                          <IconTrashOutlineRegular size={16} />
                        </button>
                      </Tooltip>
                      <Tooltip portal label={t('queue.steer')} side="bottom" delayMs={500}>
                        <button
                          type="button"
                          className={css.action}
                          aria-label={t('queue.steer')}
                          title={item.canSteer === true ? undefined : item.steerHint ?? t('queue.steer.unavailable')}
                          disabled={disabled || item.update === undefined || item.canSteer !== true}
                          onClick={() => { void apply(item, { kind: 'steer' }) }}
                        >
                          <IconSendOutlineRegular size={16} />
                        </button>
                      </Tooltip>
                    </>}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
