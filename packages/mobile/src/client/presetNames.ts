import { presetDisplayText } from '@deepseek-ai/dsh-agent-preset-registry/display'

type PresetDisplaySource = Parameters<typeof presetDisplayText>[0]
type PresetTranslate = Parameters<typeof presetDisplayText>[1]

const EMPTY_NAMES: Readonly<Record<string, string>> = {}

export class MobilePresetNames {
  private rows: readonly PresetDisplaySource[] = []
  private snapshot: Readonly<Record<string, string>> = EMPTY_NAMES
  private readonly listeners = new Set<() => void>()
  constructor(private readonly translate: PresetTranslate) {}
  readonly getSnapshot = () => this.snapshot
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  setRows(rows: readonly PresetDisplaySource[]) { this.rows = rows; this.refresh() }
  readonly refresh = (): void => {
    const next = Object.fromEntries(this.rows.map(row => [row.id, presetDisplayText(row, this.translate).name]))
    const before = Object.keys(this.snapshot), after = Object.keys(next)
    if (before.length === after.length && before.every(key => this.snapshot[key] === next[key])) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}
