import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { DocumentPreviewDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'

const NO_DEFINITIONS: readonly DocumentPreviewDefinition[] = []

export class DocumentPreviewChannel implements ObservableSnapshot<readonly DocumentPreviewDefinition[]> {
  private registry: ObservableSnapshot<readonly DocumentPreviewDefinition[]> | undefined
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): readonly DocumentPreviewDefinition[] => this.registry?.getSnapshot() ?? NO_DEFINITIONS

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  arm(registry: ObservableSnapshot<readonly DocumentPreviewDefinition[]>): () => void {
    this.registry = registry
    const off = registry.subscribe(this.emit)
    this.emit()
    return () => {
      if (this.registry !== registry) return
      off()
      this.registry = undefined
      this.emit()
    }
  }

  private readonly emit = (): void => {
    for (const listener of [...this.listeners]) listener()
  }
}

function extensionLength(path: string, extensions: readonly string[]): number {
  const name = path.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? ''
  return extensions.reduce((length, extension) => {
    const suffix = extension.replace(/^\./, '').toLowerCase()
    return suffix !== '' && name.endsWith(`.${suffix}`) ? Math.max(length, suffix.length) : length
  }, 0)
}

export function supportsSourceLines(definitions: readonly DocumentPreviewDefinition[], path: string): boolean {
  const candidates = definitions.map((definition, order) => ({
    definition, order, length: extensionLength(path, definition.extensions),
  })).filter(candidate => candidate.length > 0)
  const binary = definitions.some(definition => extensionLength(path, definition.binaryExtensions ?? []) > 0)
  const selected = candidates.sort((left, right) =>
    Number(right.definition.priority !== 'builtin') - Number(left.definition.priority !== 'builtin')
    || right.length - left.length || left.order - right.order)[0]?.definition
    ?? (!binary || candidates.length === 0 ? definitions.find(definition => definition.extensions.length === 0) : undefined)
  return selected?.loading === 'text-pages' && selected.sourceLines === true
}
