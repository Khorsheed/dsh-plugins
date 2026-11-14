import { join } from 'node:path'
import { MachineRegistry, RegistryError } from './registry.ts'

export interface Config { stateRoot?: string }
/** Exact Connection fetch routes admit only native owner Peers. */
export function registryHandler(registry: MachineRegistry) {
  return async (method: string, payload: unknown, signal: AbortSignal) => {
    const failure = (code: string, message: string) => ({ ok: false as const, error: { code, message, details: {} } })
    if (signal.aborted) return failure('cancelled', '请求已取消。')
    try {
      if (method === 'state') return { ok: true as const, value: await registry.read() }
      if (method === 'update') return { ok: true as const, value: await registry.update(payload) }
      return failure('not-found', '不支持的操作。')
    } catch (error) {
      return error instanceof RegistryError ? failure(error.code, error.message) : failure('storage-unavailable', '入口配置无法保存，请检查存储后重试。')
    }
  }
}
export function apply(ctx: any, config: Config = {}): void {
  const root = config.stateRoot ?? (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'state', 'collaboration') : join(process.cwd(), '.dsh-collaboration'))
  const registry = new MachineRegistry(root)
  ctx.inject(['connection', 'webServer'], (scope: any) => {
    if (!scope.connection?.fetch?.register) return
    const handle = registryHandler(registry)
    scope.connection.fetch.register({ path: '/api/collaboration.registry', methods: ['POST'], requestBody: 'buffered', fetch: async (request: Request) => {
      try {
        const body = await request.json() as any
        return Response.json(await handle(body?.method, body?.payload, request.signal), { headers: { 'cache-control': 'no-store' } })
      } catch { return Response.json({ ok: false, error: { code: 'invalid-request', message: '无效的入口配置请求。' } }, { status: 400 }) }
    } })
    scope.on('webserver/index-inject', (table: any[], peer: any) => {
      if (peer.principal.kind === 'owner') table.push({ kind: 'global', name: '__DSH_COLLABORATION_ENTRY__', value: true })
    })
  })
}
