export function credentialHint(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === '' || value.length < 16) return undefined
  return `${value.slice(0, 3)}…${value.slice(-4)}`
}
