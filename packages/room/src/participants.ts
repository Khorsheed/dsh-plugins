import type { RoomParticipants } from './types.ts'

/** Optional official share service. Never return its owner-only records to a viewer. */
interface Shares {
  list(): Promise<{ shares: readonly {
    sessionIds: readonly string[]; expiresAt?: string; sessionMode: 'view' | 'write';
    access?: { mode: string; identityKeyAcl: boolean; shareAllowedSubjectIds: readonly string[]; deploymentAllowedSubjectIds: readonly string[]; broadenedByDeploymentSubjects: boolean }
  }[] }>
}

/** Project only this Session's selected-account grants; links and share IDs stay private. */
export async function sessionParticipants(service: Shares | undefined, sessionId: string, now = Date.now()): Promise<RoomParticipants> {
  if (!service?.list) return { available: false, people: [], additionalAccess: false }
  const rows = (await service.list()).shares.filter(row => row.sessionIds.includes(sessionId)
    && (row.expiresAt === undefined || Date.parse(row.expiresAt) > now))
  const people = new Map<string, RoomParticipants['people'][number]>()
  let additionalAccess = false
  for (const row of rows) {
    const access = row.access
    if (!access || access.mode !== 'selected' || !access.identityKeyAcl || access.broadenedByDeploymentSubjects || access.deploymentAllowedSubjectIds.length) {
      additionalAccess = true; continue
    }
    for (const key of access.shareAllowedSubjectIds) {
      let parts: string[]
      try { parts = key.split(':').map(decodeURIComponent) } catch { additionalAccess = true; continue }
      if (parts.length !== 3 || parts.some(p => !p || /[\x00-\x1f\x7f]/.test(p)) || parts.map(encodeURIComponent).join(':') !== key) { additionalAccess = true; continue }
      const previous = people.get(key)
      people.set(key, { identityKey: key, label: parts[2]!, mode: row.sessionMode === 'write' || previous?.mode === 'write' ? 'write' : 'view' })
    }
  }
  return { available: true, people: [...people.values()].sort((a, b) => a.identityKey.localeCompare(b.identityKey)), additionalAccess }
}
