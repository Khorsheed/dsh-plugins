// A small authenticated first page, independent of the live session handshake.
// Read only cached title/recency projections. Never open a session or its log.
interface Header { id: string; origin?: string; cwd?: string; createdAt: number }
interface RecentScope {
  sessionQuery: { listSessions(signal: AbortSignal): Promise<{ header: Header }[]> }
  sessionProjections: { getProjectionsFromCache(header: Header, keys: string[], options?: { acceptLowerFormatVersion: true }): {
    values: { title?: string; sessionListMetadata?: { blank: boolean; lastPromptAt?: number } }
  } | undefined }
  workspaceRegistry: { archivedSessionIds: readonly string[] }
  webServer: { register(route: {
    kind: 'exact'; path: string; auth: 'required'
    resource(request: Request, peer?: { principal?: { kind: string } }): Promise<Response>
  }): () => void }
  effect(install: () => () => void, label: string): void
}

export function installRecent(scope: RecentScope): void {
  const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }
  let remove: () => void
  try {
    remove = scope.webServer.register({
      kind: 'exact', path: '/dsh-mobile/recent', auth: 'required',
      async resource(request, peer) {
        if (peer?.principal?.kind !== 'owner') return new Response(null, { status: 403, headers })
        try {
          const records = await scope.sessionQuery.listSessions(request.signal)
          const hidden = new Set(scope.workspaceRegistry.archivedSessionIds)
          const rows = []
          for (const { header } of records) {
            if (!header.cwd || hidden.has(header.id) || header.origin === 'subagent' || header.origin === 'side') continue
            const projections = scope.sessionProjections
            let snapshot
            try {
              // Match the official list. Only title is portable across older formats.
              snapshot = projections.getProjectionsFromCache(header, ['title', 'sessionListMetadata'])
                ?? projections.getProjectionsFromCache(header, ['title'], { acceptLowerFormatVersion: true })
            } catch { continue }
            const values = snapshot?.values
            const metadata = values?.sessionListMetadata
            if (typeof values?.title !== 'string' || !values.title || metadata?.blank) continue
            rows.push({
              id: header.id, title: values.title.slice(0, 160),
              updatedAt: Math.max(header.createdAt, metadata?.lastPromptAt ?? 0),
            })
          }
          rows.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
          return Response.json(rows.slice(0, 16), { headers })
        } catch { return new Response(null, { status: 503, headers }) }
      },
    })
  } catch { return }
  scope.effect(() => remove, 'mobile: recent session titles')
}
