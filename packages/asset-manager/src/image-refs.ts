import type { AssetAttachmentRef } from './types.ts'

const PER_SESSION = 20
const SESSIONS = 200

function bareId(id: string): string { return id.replace(/^sha256:/, '') }

export function asAssetAttachmentRef(value: unknown): AssetAttachmentRef | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const ref = value as Record<string, unknown>
  if (typeof ref.attachmentId !== 'string' || typeof ref.mediaType !== 'string') return undefined
  if (typeof ref.bytes !== 'number' || ref.bytes <= 0) return undefined
  if (typeof ref.width !== 'number' || typeof ref.height !== 'number') return undefined
  return { attachmentId: ref.attachmentId, mediaType: ref.mediaType, bytes: ref.bytes, width: ref.width, height: ref.height }
}

export class AssetImageRefCache {
  private readonly bySession = new Map<string, AssetAttachmentRef[][]>()

  observe(sessionId: string, event: { type?: unknown; data?: unknown }): void {
    if (event.type !== 'user/message') return
    const content = (event.data as { content?: unknown } | undefined)?.content
    if (!Array.isArray(content)) return
    const group: AssetAttachmentRef[] = []
    for (const block of content as { type?: unknown; attachment?: unknown }[]) {
      if (block?.type !== 'image') continue
      const ref = asAssetAttachmentRef(block.attachment)
      if (ref !== undefined) group.push(ref)
    }
    if (group.length === 0) return
    const groups = this.bySession.get(sessionId) ?? []
    groups.push(group)
    this.bySession.delete(sessionId)
    this.bySession.set(sessionId, groups.slice(-PER_SESSION))
    while (this.bySession.size > SESSIONS) this.bySession.delete(this.bySession.keys().next().value!)
  }

  resolve(sessionId: string | undefined, written?: readonly string[]): readonly AssetAttachmentRef[] {
    if (sessionId === undefined) return []
    const groups = this.bySession.get(sessionId) ?? []
    const all = groups.flat()
    if (written === undefined || written.length === 0) return groups.at(-1) ?? []
    const resolved: AssetAttachmentRef[] = []
    for (const id of written) {
      const match = all.find(ref => bareId(ref.attachmentId) === bareId(id))
      if (match !== undefined) resolved.push(match)
    }
    return resolved
  }
}
