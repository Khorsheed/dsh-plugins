import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-remote-connection'
import type {} from '@deepseek-ai/dsh-device-hub'

/** Check Host services directly; `remote.*` proxies belong only to the browser. */
export function hasOfficialDeviceLifecycle(ctx: Context): boolean {
  return ctx.get('remoteConnection') !== undefined && ctx.get('deviceHub') !== undefined
}

/** Identifiers shared by the plugin and its optional native shell. */
export const MOBILE_VERSION = '0.1.0'
export const BRIDGE_VERSION = 1
export const HANDSHAKE_PATH = '/api/mobile/handshake'
export const CONNECT_PATH = '/api/mobile/connect'
export interface MobileConnectInfo {
  state: 'ready' | 'not-configured' | 'invalid-origin' | 'untrusted-origin' | 'unsupported' | 'unreachable'
  origin: string | null
}

/** Read-only feature discovery; this does not create a login or grant access. `devicePairing` is true only when both official remote connection and Device Hub are available. */
export function mobileHandshake(devicePairing = false) {
  return {
    mobileVersion: MOBILE_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    capabilities: ['responsive-layout', 'official-composer', 'browser-session-auth', ...devicePairing ? ['official-device-hub'] : []],
    authentication: 'official-browser-session',
    devicePairing,
    pushNotifications: false,
  } as const
}

export const DIRECTORY_PATH = '/api/mobile/directories'
export interface MobileDirectoryListing {
  path: string
  parent: string | null
  entries: { name: string; path: string; hidden: boolean }[]
  truncated: boolean
}

export const TUNNEL_PATH = '/api/mobile/tunnel'
export type MobileTunnelState = 'off' | 'starting' | 'ready' | 'recovering' | 'error' | 'unsupported'
export type MobileTunnelReason = 'no-profile' | 'no-config-editor' | 'no-web-server' | 'tls-host' | 'no-cloudflared' | 'start-failed'
export interface MobileTunnelStatus {
  state: MobileTunnelState
  origin: string | null
  originUpdatedAt?: string
  reason?: MobileTunnelReason
  /** Failing stage and cause for ops (e.g. 'edge: edge-timeout'); URL- and token-shaped text redacted. */
  detail?: string
}
