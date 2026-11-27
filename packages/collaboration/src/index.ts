import { join } from 'node:path'
import { MachineRegistry, RegistryError } from './registry.ts'
import { installTaskLink } from './task-link.ts'
import { TargetAccess } from './target-access.ts'
import { ParticipantAccess } from './participant-access.ts'
import { installPageCarrier } from './page-carrier.ts'
import { installMemberAccess } from './access/service.ts'
import { installMemberHost } from './access/host.ts'
import { applicationPath, oncePath, membershipPath, guestLink } from './member-link.ts'
import { redeemGuest, guestHeaders } from './access/guest.ts'
import { MemberError } from './access/members.ts'
import { MemberAccess } from './member-access.ts'


export interface Config { stateRoot?: string }
/** Exact Connection fetch routes admit only native owner Peers. */
export function registryHandler(registry: MachineRegistry, workspaceExists?: (id: string) => boolean) {
  return async (method: string, payload: unknown, signal: AbortSignal) => {
    const failure = (code: string, message: string) => ({ ok: false as const, error: { code, message, details: {} } })
    if (signal.aborted) return failure('cancelled', '请求已取消。')
    try {
      if (method === 'state') return { ok: true as const, value: await registry.read() }
      if (method === 'update' && (payload as { action?: string })?.action === 'task-workspace') {
        const id = (payload as { workspaceId?: unknown }).workspaceId
        if (id !== null && (typeof id !== 'string' || !workspaceExists?.(id))) return failure('invalid-workspace', '工作区不存在，请重新选择。')
        return { ok: true as const, value: await registry.update(payload) }
      }
      if (method === 'update' && ['add', 'rename', 'remove'].includes((payload as { action?: string })?.action ?? '')) return { ok: true as const, value: await registry.update(payload) }
      return failure('not-found', '不支持的操作。')
    } catch (error) {
      return error instanceof RegistryError ? failure(error.code, error.message) : failure('storage-unavailable', '入口配置无法保存，请检查存储后重试。')
    }
  }
}
export function apply(ctx: any, config: Config = {}): void {
  const root = config.stateRoot ?? (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'state', 'collaboration') : join(process.cwd(), '.dsh-collaboration'))
  let access: TargetAccess | undefined
  let pages: ReturnType<typeof installPageCarrier> | undefined
  const registry = new MachineRegistry(root, async id => {
    const machine = (await registry.read()).machines.find(m => m.id === id)
    if (machine && machine.kind === 'member' && membershipPath.test(new URL(machine.address).pathname)) {
      const url = guestLink(machine.address, true)
      const reply = await fetch(url, { method: 'POST', headers: await guestHeaders(root, url), signal: AbortSignal.timeout(10000), redirect: 'error' })
      if (!reply.ok && reply.status !== 410) throw new RegistryError('leave-failed', '分享方未确认退出，请重试。')
      pages?.revoke(id)
      return
    }
    if (!access) throw new RegistryError('credentials-unavailable', '凭据服务暂不可用，请稍后移除连接。')
    await access.forget(id)
    pages?.revoke(id)
  })
  installMemberAccess(ctx, root, registry)
  installMemberHost(ctx, registry)
  // Serialize authorization and metadata mutations so removal cannot race a
  // pending login and leave that login stored after the destination is gone.
  let tail: Promise<unknown> = Promise.resolve()
  const serial = <T>(action: () => Promise<T>): Promise<T> => {
    const result = tail.then(action); tail = result.catch(() => {}); return result
  }
  ctx.inject(['connection', 'webServer'], (scope: any) => {
    if (!scope.connection?.fetch?.register) return
    installTaskLink(scope, root, registry, () => access)
    const participants = new ParticipantAccess(registry, () => scope.get('collaborationParticipantConnector'))
    const members = new MemberAccess(registry, () => scope.get('collaborationMemberConnector'))
    if (scope.webServer?.register && scope.webServer?.registerUpgrade) pages = installPageCarrier(scope, registry, () => access, participants, members)
    scope.inject(['credentials'], (child: any) => {
      const current = new TargetAccess(registry, child.credentials)
      access = current
      child.effect(() => () => { if (access === current) access = undefined })
    })
    scope.connection.fetch.register({ path: '/api/collaboration.participant', methods: ['POST'], requestBody: 'buffered', fetch: async (request: Request) => {
      const headers = { 'cache-control': 'no-store' }
      if (request.headers.get('content-type') !== 'application/json') return new Response('unsupported content type', { status: 415, headers })
      try {
        const body = await request.json() as any
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)])
        const result = await serial(async () => {
          if (body.method !== 'join') throw new RegistryError('invalid-action', '不支持的协作操作。')
          const url = new URL(body.address)
          if (oncePath.test(url.pathname)) {
            const local = await registry.read()
            if (local.revision !== body.revision || local.machines.length >= 100) throw new RegistryError('conflict', '请刷新连接列表后重试。')
            const joined = await redeemGuest(root, body.address, body.name, signal)
            if (local.machines.some(m => m.address === joined.address && m.kind === 'member')) return local
            return registry.update({ action: 'join', ...joined, revision: local.revision })
          }
          if (applicationPath.test(url.pathname)) throw new RegistryError('old-invitation', '请联系分享方生成一次性邀请链接。')
          if (url.searchParams.has('collaborationHost')) await members.connect(body.address, signal)
          else await participants.inspect(body.address, signal)
          signal.throwIfAborted()
          return registry.update({ action: 'join', name: body.name, address: body.address, revision: body.revision })
        })
        return Response.json({ ok: true, value: { ...result, participantInvitations: true } }, { headers })
      } catch (error) { return Response.json({ ok: false, error: { code: error instanceof RegistryError ? error.code : 'participant-unavailable', message: error instanceof RegistryError || error instanceof MemberError ? error.message : '无法接受邀请，请检查邀请链接和账号授权。' } }, { headers }) }
    } })
    const handle = registryHandler(registry, id => !!scope.get('workspaceRegistry')?.get(id)?.path)
    scope.connection.fetch.register({ path: '/api/collaboration.registry', methods: ['POST'], requestBody: 'buffered', fetch: async (request: Request) => {
      try {
        const body = await request.json() as any
        const result = await serial(() => handle(body?.method, body?.payload, request.signal))
        return Response.json(result.ok ? { ...result, value: { ...result.value, participantInvitations: true,
          taskWorkspaces: (scope.get('workspaceRegistry')?.list() ?? []).filter((w: any) => w.path).map((w: any) => ({ id: w.id, name: w.title ?? w.name ?? w.path })) } } : result, { headers: { 'cache-control': 'no-store' } })
      } catch { return Response.json({ ok: false, error: { code: 'invalid-request', message: '无效的入口配置请求。' } }, { status: 400 }) }
    } })
    scope.connection.fetch.register({ path: '/api/collaboration.access', methods: ['POST'], requestBody: 'buffered', fetch: async (request: Request) => {
      const headers = { 'cache-control': 'no-store' }
      if (request.headers.get('content-type') !== 'application/json') return new Response('unsupported content type', { status: 415, headers })
      try {
        const body = await request.json() as any
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
        if (body?.method === 'admission') {
          const enabled = access ? await access.admission(body.id, signal) : null
          return Response.json({ ok: true, value: enabled }, { headers })
        }
        const value = await serial(async () => {
          signal.throwIfAborted()
          const machine = (await registry.read()).machines.find(m => m.id === body?.id)
          if (machine?.kind === 'bookmark') throw new RegistryError('browser-invitation', '请打开共享入口，由分享方确认账号。')
          if (machine?.kind === 'member') {
            if (body.method !== 'check') throw new RegistryError('invalid-action', '协作权限由目标宿主管理。')
            try {
              const identity = await members.connect(machine.address, signal)
              return { state: 'authenticated', detail: `以 ${identity.name} 访问获授权的开发机。` }
            } catch (error) {
              if (error instanceof RegistryError && error.code === 'invitation-pending') return { state: 'pending', detail: error.message }
              throw error
            }
          }
          if (machine?.kind === 'share') {
            if (body.method !== 'check') throw new RegistryError('invalid-action', '协作授权由分享方管理；可以移除此入口中的连接。')
            try { const identity = await participants.inspect(machine.address, signal); return { state: 'authenticated', detail: `以 ${identity.displayName} 参与获授权的会话。` } }
            catch (error) { return { state: 'sign-in-required', detail: error instanceof RegistryError ? error.message : '协作连接暂不可用。' } }
          }
          if (!access) throw new RegistryError('credentials-unavailable', '入口凭据服务暂不可用。')
          if (body?.method === 'check') return access.check(body.id, signal)
          if (body?.method === 'authorize') return access.authorize(body.id, body.loginUrl, signal)
          if (body?.method === 'disconnect') {
            const result = await access.disconnect(body.id); pages?.revoke(body.id); return result
          }
          throw new RegistryError('invalid-action', '不支持的连接操作。')
        })
        return Response.json({ ok: true, value }, { headers })
      } catch (error) {
        return Response.json({ ok: false, error: error instanceof RegistryError ? { code: error.code, message: error.message } : { code: 'access-unavailable', message: '连接操作未完成，请重试。' } }, { headers })
      }
    } })
    scope.connection.fetch.register({ path: '/api/collaboration.open', methods: ['GET'], requestBody: 'buffered', fetch: async (request: Request) => {
      try {
        if (!pages) throw Error('Page carrier unavailable')
        const host = request.headers.get('host')
        const origin = `${scope.webServer.protocol}//${host}`
        const destination = await pages.open(new URL(request.url).searchParams.get('id') ?? '', origin)
        return new Response(null, { status: 303, headers: { location: destination, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
      } catch (error) {
        return new Response(error instanceof RegistryError ? error.message : '无法打开开发机，请返回入口检查连接。', { status: 409, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
      }
    } })
    scope.on('webserver/index-inject', (table: any[], peer: any) => {
      if (peer.principal.kind === 'owner') table.push({ kind: 'global', name: '__DSH_COLLABORATION_ENTRY__', value: true })
    })
  })
}
