import type { Context } from '@deepseek-ai/cordis'
import { OptionalCapability } from './navigation.ts'

export const PAIRING_SETTINGS_EVENT = 'dsh-mobile-pairing-settings'

/** Render the host's complete settings section. No request data crosses the native bridge. */
export function observePairingSettings(ctx: Context): OptionalCapability<boolean> {
  const available = new OptionalCapability<boolean>()
  ctx.inject(['remoteAccess' as never], scope => {
    const access = scope.get('remoteAccess' as never) as {
      whenAccess?(action: string, run: () => () => void): () => void
    } | undefined
    if (!access?.whenAccess) return
    return access.whenAccess('remoteConnection/pairingRequests', () =>
      scope.slots.inject('settings.section' as never, () => {
        // The host factory declares settings.section for its lifetime.
        const sync = () => available.set(scope.slots.entries('settings.section').some(row => row.options.id === 'remote-connection'))
        const off = scope.slots.subscribe('settings.section', sync)
        sync()
        return () => { off(); available.set(undefined) }
      }))
  })
  return available
}
