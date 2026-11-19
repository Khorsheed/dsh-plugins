/** Isolated acceptance identity authority. Never included in the published plugin. */
import { readFileSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
export function apply(ctx, config) {
  const data = JSON.parse(readFileSync(config.file, 'utf8'))
  if (!['http://127.0.0.1:4898', 'http://127.0.0.1:4998', 'http://127.0.0.1:5098'].includes(data.origin)) throw Error('Acceptance identity requires the isolated loopback target')
  const account = id => ({ providerId: 'acceptance', tenantId: 'local', subjectId: id })
  if (config.role === 'target') ctx.provide('collaborationAdmission', {
    label: '本机验收账号（仅用于本地验证，不代表生产登录）', publicOrigin: data.origin,
    accounts: async () => Object.keys(data.keys).map(id => ({ account: account(id), name: id === 'alice' ? 'Alice' : 'Bob' })),
    async authenticate(request) {
      const value = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
      for (const [id, secret] of Object.entries(data.keys)) {
        if (value.length === secret.length && timingSafeEqual(Buffer.from(value), Buffer.from(secret))) return account(id)
      }
    },
  })
  else {
    if (!['alice', 'bob'].includes(config.role)) throw Error('Unknown acceptance account')
    ctx.provide('collaborationMemberConnector', {
      async connect(origin) {
        if (origin !== data.origin) throw Error('Acceptance account is pinned to its target')
        return { headers: async () => ({ authorization: 'Bearer ' + data.keys[config.role] }) }
      },
    })
  }
}
