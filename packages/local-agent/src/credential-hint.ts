import { createHash } from 'node:crypto'

export function credentialHint(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const fingerprint = createHash('sha256').update(value).digest('hex').slice(0, 8)
  const masked = value.length >= 16 ? `${value.slice(0, 3)}…${value.slice(-4)}` : '…'
  return `${masked} · ${fingerprint}`
}
