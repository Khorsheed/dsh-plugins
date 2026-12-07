import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { boot, initProfile, loadProfileDirectory, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import Registry from '@deepseek-ai/dsh-typert-registry'
import Access from '@deepseek-ai/dsh-api-remote-access'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { afterEach, expect, it } from 'vitest'
import { installMemberAccess, type CollaborationMembers } from '../src/access/service.ts'
import { emptyGrant } from '../src/access/permissions.ts'

const parent = join(import.meta.dirname, '../lib/test-member-plugins')
const harness = process.env.DSH_HARNESS ?? fileURLToPath(new URL('../../../../deepseek-harness', import.meta.url))
afterEach(async () => { await rm(parent, { recursive: true, force: true }) })

it('reads and toggles real installed bundles with separate authority, while install/remove remain denied', async () => {
  await mkdir(parent, { recursive: true })
  const home = await mkdtemp(join(parent, 'case-')), dir = join(home, 'profiles', 'test'), anchor = join(home, 'package.json')
  await writeFile(anchor, JSON.stringify({ name: 'member-test-installation', dependencies: {} }))
  initProfile(dir, ['fixture-core', 'fixture-addon'])
  for (const name of ['fixture-core', 'fixture-addon']) {
    const root = join(dir, 'node_modules', name); await mkdir(root, { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ name, version: '1.0.0', type: 'module', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    await writeFile(join(root, 'cordis.patch.yml'), JSON.stringify([{ insert: name === 'fixture-core' ? [{ id: 'manager', name: 'cordis:manager' }] : [] }]))
  }
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'member-test-profile', dependencies: { 'fixture-addon': '1.0.0' }, dsh: { profile: { bundles: ['fixture-core', 'fixture-addon'] } } }))
  await writeFile(join(dir, 'cordis.yml'), '[]')
  const profileContextSource = await readFile(join(harness, 'packages/boot/app-boot/src/profile-context.ts'), 'utf8')
  const overlayField = profileContextSource.includes('readonly overlays:') ? { overlays: [] } : { overlayPaths: [] }
  const profile: ProfileContext = { name: 'test', startedBundles: loadProfileDirectory('test', dir, anchor).layers.map(l => l.packageName), dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor, cwd: home, home, ...overlayField, telemetryDisabledEnv: undefined }
  const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), ctx => {
    ctx.provide('profileContext', profile); ctx.loader.builtins.manager = PluginManager
  })
  try {
    await ctx.plugin(Registry); await ctx.plugin(Access); await ctx.plugin(Gateway)
    ctx.provide('connection', { createPeer: (options: any) => new Peer(ctx, options), fetch: { register: () => () => {} } } as never)
    installMemberAccess(ctx, home); await new Promise<void>(resolve => setTimeout(resolve, 0))
    const service = ctx.get('collaborationMembers') as CollaborationMembers; await service.ready
    const account = { providerId: 'fixture', tenantId: 'team', subjectId: 'alice' }
    await service.store.update({ action: 'enable', enabled: true, revision: 0 })
    const member = { action: 'put', account, name: 'Alice', expiresAt: null, grant: { ...emptyGrant(), permissions: ['plugins.read'] } }
    await service.store.update({ ...member, revision: 1 })
    let peer = service.admitVerifiedAccount(account)
    const call = (method: string, args = {}) => ctx.typertGateway.invoke({ peer: peer as never, namespace: 'pluginManager', method, args })
    expect(await call('listBundles')).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'fixture-addon' })]))
    for (const [method, args] of [
      ['setBundleEnabled', { name: 'fixture-addon', enabled: false }], ['removeBundle', { name: 'fixture-addon' }], ['installBundle', { spec: 'fixture-other' }],
    ] as const) await expect(call(method, args)).rejects.toMatchObject({ code: 'remote-access/denied' })
    await service.store.update({ ...member, revision: 2, grant: { ...member.grant, permissions: ['plugins.read', 'plugins.toggle'] } })
    expect(peer.signal.aborted).toBe(true); peer = service.admitVerifiedAccount(account)
    await call('setBundleEnabled', { name: 'fixture-addon', enabled: false })
    expect(JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).dsh.profile.bundles).not.toContain('fixture-addon')
    await expect(call('removeBundle', { name: 'fixture-addon' })).rejects.toMatchObject({ code: 'remote-access/denied' })
  } finally { await ctx.fiber.dispose(); await rm(home, { recursive: true, force: true }) }
})
