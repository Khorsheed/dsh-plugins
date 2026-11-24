import type { HandwritingEditorTool } from './preferences.ts'

export const PENCIL_DOUBLE_TAP_EVENT = 'dsh-mobile-pencil-double-tap'

const mountedEditors = new Set<symbol>()
let activeEditor: symbol | undefined

export function activatePencilEditor(id: symbol): void {
  mountedEditors.add(id)
  activeEditor = id
}

export function deactivatePencilEditor(id: symbol): void {
  mountedEditors.delete(id)
  if (activeEditor === id) activeEditor = [...mountedEditors].at(-1)
}

export function isActivePencilEditor(id: symbol): boolean {
  return activeEditor === id
}

export function nextToolAfterPencilDoubleTap(current: HandwritingEditorTool, previous: 'pen' | 'marker'): HandwritingEditorTool {
  return current === 'eraser' ? previous : 'eraser'
}
