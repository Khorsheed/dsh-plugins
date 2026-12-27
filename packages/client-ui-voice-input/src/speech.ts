/**
 * The host speech Remote's wire face, declared structurally: no host package
 * is imported, so this library compiles against any host line. When the
 * official API graduates from experimental, only this module changes.
 *
 * @module @khorsheed/dsh-client-ui-voice-input/speech
 */

/** Provider facts and readiness, as advertised by the Host. */
export interface SpeechProviderView {
  readonly id: string
  readonly name: string
  readonly location: 'host-local' | 'cloud'
  readonly languages: readonly string[]
  readonly preparation: { readonly phase: string }
}

/** Provider choices and audio intake limits. */
export interface SpeechCatalog {
  readonly providers: readonly SpeechProviderView[]
  readonly selection: { readonly providerId: string; readonly language: string }
  readonly maxAudioBytes: number
  readonly maxDurationSeconds: number
}

/** Final transcription; an empty string means no speech was recognized. */
export interface Transcript {
  readonly text: string
  readonly audioSeconds: number
  readonly inferenceSeconds: number
}

/** The Remote envelope, structurally identical to the host's RemoteResult. */
export type VoiceResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly message: string } }

/** The slice of `remote.speech` the controller consumes. */
export interface SpeechRemote {
  catalog(): Promise<VoiceResult<SpeechCatalog>>
  transcribe(
    request: { readonly audioBase64: string; readonly providerId?: string; readonly language?: string },
    signal: AbortSignal,
  ): Promise<VoiceResult<Transcript>>
}

/**
 * Probe the optional host speech Remote through the caller's cordis context.
 * @param ctx - any context with cordis `get` semantics.
 * @returns the Remote face, or undefined when the composition has no speech capability.
 */
export function probeSpeechRemote(ctx: { get(name: string): unknown }): SpeechRemote | undefined {
  try {
    const remote = ctx.get('remote:speech') as Partial<SpeechRemote> | undefined
    return typeof remote?.catalog === 'function' && typeof remote.transcribe === 'function'
      ? remote as SpeechRemote
      : undefined
  } catch {
    return undefined
  }
}

/** A reactive speech-Remote handle: `remote()` reads the current face, `subscribe` fires on install/withdrawal. */
export interface SpeechWatch {
  readonly remote: () => SpeechRemote | undefined
  readonly subscribe: (listener: () => void) => () => void
}

/** The cordis surface the watch needs (structural, no host import). */
export interface SpeechWatchScope {
  get(name: string): unknown
  effect(fn: () => unknown): void
}

export interface SpeechWatchContext extends SpeechWatchScope {
  inject(names: readonly string[], callback: (scope: SpeechWatchScope) => void): void
}

/**
 * Watch the optional speech Remote instead of probing once: Remote namespace
 * services install asynchronously AFTER a plugin applies (and an experimental
 * bundle can be enabled later still), so a one-time probe caches a stale
 * undefined. `ctx.inject` fires when the namespace service lands and its
 * effect cleanup fires on withdrawal.
 */
export function watchSpeechRemote(ctx: SpeechWatchContext): SpeechWatch {
  let current = probeSpeechRemote(ctx)
  const listeners = new Set<() => void>()
  const publish = (next: SpeechRemote | undefined): void => {
    if (current === next) return
    current = next
    for (const listener of listeners) listener()
  }
  ctx.inject(['remote:speech'], scope => {
    publish(probeSpeechRemote(scope) ?? probeSpeechRemote(ctx))
    scope.effect(() => () => { publish(undefined) })
  })
  return {
    remote: () => current,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
