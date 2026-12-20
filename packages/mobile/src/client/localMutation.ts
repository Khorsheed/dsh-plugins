// Editor-owned changes never move shell anchors. Insertion/removal of the
// editor itself still targets its parent and must reach the shell.
export function editorMutation(record: MutationRecord): boolean {
  const element = record.target instanceof Element ? record.target : record.target.parentElement
  return !!element?.closest('[data-handwriting-editor]')
}
