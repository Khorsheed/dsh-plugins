export function canDrawWithPointer(pointer: Pick<PointerEvent, 'pointerType'>): boolean {
  return pointer.pointerType !== 'touch'
}

export function pressureForPointer(pointer: Pick<PointerEvent, 'pointerType' | 'pressure'>, enabled: boolean): number {
  if (!enabled || pointer.pointerType !== 'pen' || !Number.isFinite(pointer.pressure) || pointer.pressure <= 0) return 0.7
  return Math.min(1, Math.max(0.05, pointer.pressure))
}
