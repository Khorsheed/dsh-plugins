import { useState, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AssetAttachmentRef } from '../types.ts'
import type { AssetPanelProps } from './contract.ts'
import { outcome, useLoad } from './format.ts'
import css from './AssetPanel.module.css'

export function uniqueSources(refs: readonly AssetAttachmentRef[]): AssetAttachmentRef[] {
  return [...new Map(refs.map(ref => [ref.attachmentId.replace(/^sha256:/, ''), ref])).values()]
}

function SourceImage({ p, attachment, index, onOpen }: { p: AssetPanelProps; attachment: AssetAttachmentRef; index: number; onOpen: (attachment: AssetAttachmentRef) => void }): ReactNode {
  const loaded = useLoad(() => outcome(p.readAttachment(attachment)), [attachment.attachmentId])
  if (loaded.data === undefined) return <div className={css.sourcePlaceholder}>{loaded.error === undefined ? '读取截图中…' : '截图读取失败'}</div>
  return <button type="button" className={css.source} aria-label={`查看来源截图 ${index + 1} 大图`} title="查看大图" onClick={() => { onOpen(attachment) }}><img className={css.thumb} src={`data:${loaded.data.mediaType};base64,${loaded.data.data}`} alt={`资产来源截图 ${index + 1}`} /></button>
}

function FullSourceImage({ p, attachment, index }: { p: AssetPanelProps; attachment: AssetAttachmentRef; index: number }): ReactNode {
  const loaded = useLoad(() => outcome(p.readAttachment(attachment)), [attachment.attachmentId])
  if (loaded.data === undefined) return <div className={css.sourcePlaceholder}>{loaded.error ?? '读取截图中…'}</div>
  return <img className={css.zoomedImage} src={`data:${loaded.data.mediaType};base64,${loaded.data.data}`} alt={`资产来源截图 ${index + 1}`} />
}

interface SourceSelection {
  readonly name: string
  readonly selected: readonly AssetAttachmentRef[]
  readonly disabled?: boolean | undefined
  readonly onToggle: (ref: AssetAttachmentRef) => void
}

export function SourceDialog({ p, refs, title, onClose, selection, editing, onToggleEditing }: { p: AssetPanelProps; refs: readonly AssetAttachmentRef[]; title: string; onClose: () => void; selection?: SourceSelection | undefined; editing?: boolean | undefined; onToggleEditing?: (() => void) | undefined }): ReactNode {
  const unique = uniqueSources(refs)
  return <Modal open title={title} closeLabel="关闭" onClose={onClose} backdropBlur={false} className={css.imageModal ?? ''} contentClassName={css.imageModalContent ?? ''}>{onToggleEditing !== undefined && <button type="button" className={css.sourceLink} onClick={onToggleEditing}>{editing === true ? '完成选择' : '选择其他截图'}</button>}<div className={css.sourceModalList}>{unique.map((ref, index) => <div key={ref.attachmentId} className={css.sourceChoice}><FullSourceImage p={p} attachment={ref} index={index} />{selection !== undefined && <label><input type="checkbox" aria-label={`用于「${selection.name}」的截图 ${index + 1}`} checked={selection.selected.some(candidate => candidate.attachmentId === ref.attachmentId)} disabled={selection.disabled} onChange={() => { selection.onToggle(ref) }} />用于「{selection.name}」</label>}</div>)}</div></Modal>
}

export function SourceLink({ p, refs, name, availableRefs, onChange, disabled }: { p: AssetPanelProps; refs: readonly AssetAttachmentRef[]; name: string; availableRefs?: readonly AssetAttachmentRef[] | undefined; onChange?: ((refs: readonly AssetAttachmentRef[]) => void) | undefined; disabled?: boolean | undefined }): ReactNode {
  const [open, setOpen] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const unique = uniqueSources(refs)
  const candidates = uniqueSources(availableRefs === undefined || availableRefs.length === 0 ? refs : availableRefs)
  const editing = onChange !== undefined && (selecting || unique.length === 0)
  if (candidates.length === 0) return null
  const selection = onChange === undefined ? undefined : {
    name,
    selected: unique,
    disabled,
    onToggle: (ref: AssetAttachmentRef) => {
      const next = unique.some(candidate => candidate.attachmentId === ref.attachmentId) ? unique.filter(candidate => candidate.attachmentId !== ref.attachmentId) : [...unique, ref]
      onChange(candidates.filter(candidate => next.some(selected => selected.attachmentId === candidate.attachmentId)))
    },
  }
  return <><button type="button" className={css.sourceLink} disabled={disabled} aria-label={`查看${name}的来源截图`} onClick={() => { setSelecting(false); setOpen(true) }}>{unique.length === 0 ? '关联截图' : `查看截图${unique.length > 1 ? `（${unique.length}）` : ''}`}</button>{open && <SourceDialog p={p} refs={editing ? candidates : unique} title={`${name} · 来源截图`} selection={editing ? selection : undefined} editing={editing} onToggleEditing={onChange === undefined ? undefined : () => { setSelecting(value => !value) }} onClose={() => { setSelecting(false); setOpen(false) }} />}</>
}

export function SourceGallery({ p, refs, collapsible = false }: { p: AssetPanelProps; refs: readonly AssetAttachmentRef[]; collapsible?: boolean }): ReactNode {
  const [zoomed, setZoomed] = useState<AssetAttachmentRef | undefined>()
  const unique = uniqueSources(refs)
  if (unique.length === 0) return null
  const zoomedIndex = unique.findIndex(ref => ref.attachmentId === zoomed?.attachmentId)
  const grid = <div className={css.sourceGrid}>{unique.map((ref, index) => <SourceImage key={ref.attachmentId} p={p} attachment={ref} index={index} onOpen={setZoomed} />)}</div>
  return <section className={css.sourceGallery}>{collapsible ? <details className={css.sourceDisclosure}><summary className={css.sourceTitle}>来源截图（{unique.length}）</summary>{grid}</details> : <><div className={css.sourceTitle}>来源截图（{unique.length}）</div>{grid}</>}{zoomed !== undefined && <SourceDialog p={p} refs={[zoomed]} title={`来源截图${zoomedIndex < 0 ? '' : ` ${zoomedIndex + 1} / ${unique.length}`}`} onClose={() => { setZoomed(undefined) }} />}</section>
}
