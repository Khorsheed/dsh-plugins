/** Narrow lab permission for the real Room composer, without rewriting its RPC. */
export function nativeExecutionBindings(config: any, principal: any, sessionId: string) {
  if (!config.agentMode || !config.selectorMode || !config.actors.some((actor: any) => actor.name === principal.actor && actor.canRun)) return []
  return [{
    role: { name: 'native-room-builder', resource: 'session', actions: ['room/postMessage'] },
    resource: { kind: 'session', id: sessionId },
    condition: ({ args }: any) => {
      if (!args) return { kind: 'allow' }
      const request = args.request
      // This fixture tests one explicitly addressed member. Refuse additional
      // leading mentions, picked targets, attachments and continuation controls.
      // Bare coordinator routing / authenticated authorship are separate work.
      const match = typeof request?.text === 'string' && /^@Builder\s+([^@][\s\S]*)$/.exec(request.text.trim())
      const allowed = request?.sessionId === sessionId && match && !match[1]!.trimStart().startsWith('@')
        && (!request.targets || Array.isArray(request.targets) && request.targets.every((name: unknown) => name === 'Builder'))
        && !request.attachments?.length && !request.continues?.length && request.task === undefined
      return allowed ? { kind: 'allow' } : { kind: 'deny', reason: 'fixture-only-explicit-builder-text' }
    },
  }]
}
