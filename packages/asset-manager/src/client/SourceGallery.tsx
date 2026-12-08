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

export function SourceDialog({ p, refs, title, onClose }: { p: AssetPanelProps; refs: readonly AssetAttachmentRef[]; title: string; onClose: () => void }): ReactNode {
  const unique = uniqueSources(refs)
  return <Modal open title={title} closeLabel="关闭" onClose={onClose} backdropBlur={false} className={css.imageModal ?? ''} contentClassName={css.imageModalContent ?? ''}><div className={css.sourceModalList}>{unique.map((ref, index) => <FullSourceImage key={ref.attachmentId} p={p} attachment={ref} index={index} />)}</div></Modal>
}

export function SourceLink({ p, refs, name }: { p: AssetPanelProps; refs: readonly AssetAttachmentRef[]; name: string }): ReactNode {
  const [open, setOpen] = useState(false)
  const unique = uniqueSources(refs)
  if (unique.length === 0) return null
  return <><button type="button" className={css.sourceLink} aria-label={`查看${name}的来源截图`} onClick={() => { setOpen(true) }}>查看截图{unique.length > 1 ? `（${unique.length}）` : ''}</button>{open && <SourceDialog p={p} refs={unique} title={`${name} · 来源截图`} onClose={() => { setOpen(false) }} />}</>
}

export function SourceGallery({ p, refs, collapsible = false }: { p: AssetPanelProps; refs: readonly AssetAttachmentRef[]; collapsible?: boolean }): ReactNode {
  const [zoomed, setZoomed] = useState<AssetAttachmentRef | undefined>()
  const unique = uniqueSources(refs)
  if (unique.length === 0) return null
  const zoomedIndex = unique.findIndex(ref => ref.attachmentId === zoomed?.attachmentId)
  const grid = <div className={css.sourceGrid}>{unique.map((ref, index) => <SourceImage key={ref.attachmentId} p={p} attachment={ref} index={index} onOpen={setZoomed} />)}</div>
  return <section className={css.sourceGallery}>{collapsible ? <details className={css.sourceDisclosure}><summary className={css.sourceTitle}>来源截图（{unique.length}）</summary>{grid}</details> : <><div className={css.sourceTitle}>来源截图（{unique.length}）</div>{grid}</>}{zoomed !== undefined && <SourceDialog p={p} refs={[zoomed]} title={`来源截图${zoomedIndex < 0 ? '' : ` ${zoomedIndex + 1} / ${unique.length}`}`} onClose={() => { setZoomed(undefined) }} />}</section>
}
