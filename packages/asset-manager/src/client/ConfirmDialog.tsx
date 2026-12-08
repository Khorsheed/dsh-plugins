import { useEffect, useRef, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './AssetPanel.module.css'

export function ConfirmDialog({ title, lines, keep, confirmLabel, cancelLabel = '取消', busy, error, onConfirm, onCancel }: { title: string; lines: readonly string[]; keep: string; confirmLabel: string; cancelLabel?: string | undefined; busy: boolean; error?: string | undefined; onConfirm: () => void; onCancel: () => void }): ReactNode {
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancelRef.current?.focus() }, [])
  const close = (): void => { if (!busy) onCancel() }
  return <Modal open onClose={close} closeLabel="取消" title={title} footer={<><Button ref={cancelRef} variant="outline" disabled={busy} onClick={close}>{cancelLabel}</Button><Button variant="outline" className={css.dialogDanger} disabled={busy} onClick={onConfirm}>{confirmLabel}</Button></>}>
    <div className={css.dialogBody}><ul>{lines.map(line => <li key={line}>{line}</li>)}</ul><p>{keep}</p>{error !== undefined && <div className={css.error}>{error}</div>}</div>
  </Modal>
}
