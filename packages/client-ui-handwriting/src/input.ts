export function canDrawWithPointer(pointer: Pick<PointerEvent, 'pointerType'>): boolean {
  return pointer.pointerType !== 'touch'
}

export function pressureForPointer(pointer: Pick<PointerEvent, 'pointerType' | 'pressure'>, sensitivity: number): number {
  if (sensitivity <= 0 || pointer.pointerType !== 'pen' || !Number.isFinite(pointer.pressure) || pointer.pressure <= 0) return 0.7
  const pressure = Math.min(1, Math.max(0.05, pointer.pressure))
  if (sensitivity >= 1) return pressure
  return 0.7 + (pressure - 0.7) * sensitivity
}
