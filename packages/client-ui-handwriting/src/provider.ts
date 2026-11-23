import { normalizeHandwritingDocument, type HandwritingDocument } from './model.ts'

export const HANDWRITING_BRIDGE_VERSION = 1
export const HANDWRITING_CAPABILITY = 'handwriting'

export interface HandwritingResult {
  readonly document: HandwritingDocument
  readonly png?: Blob
  readonly nativeArchive?: Blob
}

export interface HandwritingProvider {
  readonly kind: 'web' | 'pencilkit'
  available(): boolean
  open(document: HandwritingDocument): Promise<HandwritingResult>
}

export interface NativeHandwritingResult {
  readonly requestId: string
  readonly status: 'done' | 'cancelled' | 'error'
  readonly document?: unknown
  readonly pngBase64?: string
  readonly archiveBase64?: string
  readonly message?: string
}

declare global {
  interface Window {
    __DSH_MOBILE_SHELL__?: { bridgeVersion: number; capabilities?: readonly string[] }
    webkit?: { messageHandlers?: { dshMobile?: { postMessage(value: unknown): void } } }
  }
}

function availableNative(): boolean {
  return window.__DSH_MOBILE_SHELL__?.bridgeVersion === HANDWRITING_BRIDGE_VERSION
    && window.__DSH_MOBILE_SHELL__.capabilities?.includes(HANDWRITING_CAPABILITY) === true
    && window.webkit?.messageHandlers?.dshMobile !== undefined
}

function bytes(base64: string, type: string): Blob {
  const binary = atob(base64)
  const data = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) data[index] = binary.charCodeAt(index)
  return new Blob([data], { type })
}

export class PencilKitProvider implements HandwritingProvider {
  readonly kind = 'pencilkit' as const

  constructor(private readonly timeoutMs = 60_000) {}

  available(): boolean {
    return availableNative()
  }

  open(document: HandwritingDocument): Promise<HandwritingResult> {
    if (!this.available()) return Promise.reject(new Error('native handwriting is unavailable'))
    const requestId = `hw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
    return new Promise<HandwritingResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        window.removeEventListener('dsh-handwriting-result', listener)
        reject(new Error('native handwriting timed out'))
      }, this.timeoutMs)
      const listener = (event: Event): void => {
        const result = (event as CustomEvent<NativeHandwritingResult>).detail
        if (result.requestId !== requestId) return
        clearTimeout(timer)
        window.removeEventListener('dsh-handwriting-result', listener)
        if (result.status === 'cancelled') { reject(new Error('cancelled')); return }
        if (result.status === 'error' || result.document === undefined) { reject(new Error(result.message ?? 'native handwriting failed')); return }
        resolve({
          document: normalizeHandwritingDocument(result.document),
          ...(result.pngBase64 === undefined ? {} : { png: bytes(result.pngBase64, 'image/png') }),
          ...(result.archiveBase64 === undefined ? {} : { nativeArchive: bytes(result.archiveBase64, 'application/x-dsh-pencilkit') }),
        })
      }
      window.addEventListener('dsh-handwriting-result', listener)
      window.webkit?.messageHandlers?.dshMobile?.postMessage({ type: 'handwriting.open', bridgeVersion: HANDWRITING_BRIDGE_VERSION, requestId, document })
    })
  }
}
