/** Run the real orchestrator with fake executables and an isolated home: no production processes. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const repo = resolve(import.meta.dirname, '..'), roots: string[] = []

// One orchestrator run takes 2–8s; the budget only has to catch a hang. 15s
// killed healthy runs on a loaded machine (status null mid-flow), and now that
// runs are async a long test no longer stalls the worker's RPC, so the budget
// can be honest. Tests run the orchestrator up to twice.
const RUN_BUDGET_MS = 60_000
vi.setConfig({ testTimeout: 2 * RUN_BUDGET_MS + 30_000 })
afterEach(() => { for (const p of roots.splice(0)) rmSync(p, { recursive: true, force: true }) })

// Stub only the external command boundary. The production orchestrator and scanner run unchanged.
// The pack step models pack-dist's workspace:* → ^<version> family-edge rewrite (so a family
// bundle's tarball carries registry-style member edges); the install step models transitive
// resolution through the pnpm-workspace.yaml overrides pins — a family bundle's members land
// inside its own dependency tree, nested here the way pnpm nests them under the store entry.
const STUB = `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');const cmd=path.basename(process.argv[1]),args=process.argv.slice(2),home=process.env.DSH_HOME,profile=path.join(home,'profiles/web'),file=path.join(profile,'package.json');
fs.appendFileSync(process.env.CALL_LOG,JSON.stringify([cmd,...args])+'\\n');
if(process.env.FAILURE==='add'&&cmd==='node'&&args[1]==='plugin')process.exit(3);
if(process.env.FAILURE==='gate'&&cmd==='node'&&['preflight','schedule-exit'].includes(args[1]))process.exit(4);
if(process.env.FAILURE==='build'&&cmd==='pnpm'&&args.includes('build'))process.exit(5);
if(cmd==='git'){const a=args[0]==='-C'?args.slice(2):args;if(a[0]==='rev-parse')process.stdout.write((a[1]==='HEAD'?(process.env.GIT_HEAD??'fixture-main'):(process.env.GIT_MAIN??'fixture-main'))+'\\n');if(a[0]==='status'&&process.env.GIT_STATUS)process.stdout.write(process.env.GIT_STATUS+'\\n');process.exit(0);}
if(cmd==='npx') { const dir=args[args.indexOf('--package')+1],out=args[args.indexOf('--out')+1],p=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8')); for(const sec of ['dependencies','peerDependencies','devDependencies'])for(const [n,s]of Object.entries(p[sec]??{}))if(String(s).startsWith('workspace:')){for(const d of fs.readdirSync('packages')){const q=path.join('packages',d,'package.json');if(fs.existsSync(q)){const w=JSON.parse(fs.readFileSync(q,'utf8'));if(w.name===n){p[sec][n]='^'+w.version;break}}}} fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'khorsheed-'+p.name.replace('@khorsheed/','')+'-'+p.version+'.tgz'),JSON.stringify(p)); }
if(cmd==='pnpm'&&args[0]==='pack') { const out=args[args.indexOf('--pack-destination')+1],p=JSON.parse(fs.readFileSync(path.join(process.cwd(),'package.json'),'utf8'));fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'deepseek-ai-'+p.name.replace('@deepseek-ai/','')+'-'+p.version+'.tgz'),JSON.stringify(p)); }
if(cmd==='tar'&&args[0]==='-xzOf')process.stdout.write(fs.readFileSync(args[1],'utf8'));
if(cmd==='node'&&args[1]==='plugin') { const p=JSON.parse(fs.readFileSync(file));for(const tar of args.slice(args.indexOf('add')+1)){const pkg=JSON.parse(fs.readFileSync(tar));p.dependencies[pkg.name]='file:'+tar;if(process.env.FAILURE!=='registration'&&!p.dsh.profile.bundles.includes(pkg.name))p.dsh.profile.bundles.push(pkg.name);}fs.writeFileSync(file,JSON.stringify(p)); }
if(cmd==='pnpm'&&args[0]==='install') { const p=JSON.parse(fs.readFileSync(file)),ws=fs.existsSync(path.join(profile,'pnpm-workspace.yaml'))?fs.readFileSync(path.join(profile,'pnpm-workspace.yaml'),'utf8'):'';
 const pin=(n)=>{const tag="'"+n+"': 'file:";const i=ws.indexOf(tag);if(i<0)return null;const rest=ws.slice(i+tag.length);return rest.slice(0,rest.indexOf("'"));};
 const materialize=(pkg,dir)=>{fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify(pkg));if(pkg.dsh&&pkg.dsh.bundle&&pkg.dsh.bundle.patch&&process.env.FAILURE!=='patch')fs.writeFileSync(path.join(dir,pkg.dsh.bundle.patch),'# fixture');};
 for(const [name,spec] of Object.entries(p.dependencies)){const pkg=JSON.parse(fs.readFileSync(spec.slice(5))),dir=path.join(profile,'node_modules',name);materialize(pkg,dir);for(const [dn,ds]of Object.entries(pkg.dependencies??{})){if(String(ds).startsWith('file:'))continue;const tar=pin(dn);if(tar)materialize(JSON.parse(fs.readFileSync(tar)),path.join(dir,'node_modules',dn));}}
 if(process.env.FAILURE==='installed-link')fs.symlinkSync('absent',path.join(profile,'node_modules/lost')); }
if(cmd==='node'&&(args[1]==='schedule-exit'||args[1]==='reconfigure'))fs.appendFileSync(path.join(home,'state/watchdog.log'),'canary PASS\\n');
if(cmd==='curl'){const marker=path.join(home,'curl-once');const first=process.env.FAILURE==='http-once'&&!fs.existsSync(marker);fs.writeFileSync(marker,'1');process.stdout.write(first?'500':'401');}
`
/**
 * Run the orchestrator as an async child. A spawnSync here froze the vitest
 * worker's event loop for the whole file (100s+ under load) and tripped
 * the worker's 60s `onTaskUpdate` RPC timeout with every assertion
 * green — see build/vitest-yield.ts.
 */
function runOrchestrator(cwd: string, args: string[], env: Record<string, string>): Promise<{ status: number | null; output: string; calls: string[][] }> {
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ['--import', tsx, join(repo, 'scripts/deploy-3080.mts'), ...args], { cwd, env: { ...process.env, ...env }, timeout: RUN_BUDGET_MS })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
    child.on('error', fail)
    child.on('close', status => {
      const log = join(cwd, 'calls')
      const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(x => JSON.parse(x) as string[]) : []
      done({ status, output, calls })
    })
  })
}

function writeStubs(bin: string) {
  for (const command of ['node', 'pnpm', 'npx', 'git', 'sleep', 'curl', 'tar']) { const p = join(bin, command); writeFileSync(p, STUB); chmodSync(p, 0o755) }
}

function fixture({ dependency = true, bundle = true, selfMounting = true, failure = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'deploy-flow-')); roots.push(root)
  const home = join(root, 'home'), harness = join(root, 'harness'), profile = join(home, 'profiles/web'), bin = join(root, 'bin')
  for (const p of [profile, bin, join(home, 'state'), join(home, 'tarballs'), join(harness, 'apps/cli/lib'), join(root, 'packages/demo')]) mkdirSync(p, { recursive: true })
  const name = '@khorsheed/dsh-demo', old = join(home, 'tarballs/khorsheed-dsh-demo-1.0.0+old.tgz')
  writeFileSync(old, '{}')
  writeFileSync(join(harness, 'apps/cli/lib/bin.js'), '// fixture')
  writeFileSync(join(root, 'packages/demo/package.json'), JSON.stringify({ name, version: '1.0.0', ...(selfMounting ? { dsh: { bundle: { patch: 'cordis.patch.yml' } } } : {}) }))
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ dependencies: dependency ? { [name]: `file:${old}` } : {}, dsh: { profile: { bundles: bundle ? [name] : [] } } }))
  writeFileSync(join(profile, 'pnpm-workspace.yaml'), "overrides:\nminimumReleaseAgeExclude:\n  - '@khorsheed/*'\n")
  writeStubs(bin)
  // The member identity is blanked by default: a test run from inside a
  // local-agent member must not inherit the member guard.
  return { root, home, harness, old, profile, run(noRestart = true, extra: string[] = [], env: Record<string, string> = {}) {
    return runOrchestrator(root, ['--package', 'packages/demo', ...(noRestart ? ['--no-restart'] : []), ...extra], { DSH_HOME: home, DSH_HARNESS: harness, PATH: bin, CALL_LOG: join(root, 'calls'), FAILURE: failure, DSH_LOCAL_AGENT_MEMBER: '', DSH_LOCAL_AGENT_ROOM: '', ...env })
  } }
}

describe('deploy 3080 flow', () => {
  function retiredFixture(failure = '') {
    const f = fixture({ dependency: false, bundle: false, failure })
    const oldName = '@khorsheed/dsh-old-demo'
    writeFileSync(join(f.profile, 'package.json'), JSON.stringify({ dependencies: { [oldName]: `file:${f.old}` }, dsh: { profile: { bundles: [oldName] } } }))
    writeFileSync(join(f.profile, 'pnpm-workspace.yaml'), `overrides:\n  '${oldName}': 'file:${f.old}'\nminimumReleaseAgeExclude:\n  - '@khorsheed/*'\n`)
    return { ...f, oldName, extra: ['--replace', `${oldName}=@khorsheed/dsh-demo`] }
  }
  it('replaces a direct identity after packing, backs up config, and retries idempotently', async () => {
    const f = retiredFixture(), before = readFileSync(join(f.profile, 'package.json'), 'utf8')
    const r = await f.run(false, f.extra)
    expect(r.status, r.output).toBe(0)
    const installed = JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8'))
    expect(installed.dependencies[f.oldName]).toBeUndefined()
    expect(installed.dsh.profile.bundles).toEqual(['@khorsheed/dsh-demo'])
    expect(readFileSync(join(f.profile, 'pnpm-workspace.yaml'), 'utf8')).not.toContain(f.oldName)
    const backups = join(f.home, 'state/deploy-replacements')
    expect(readFileSync(join(backups, readdirSync(backups)[0]!, 'package.json'), 'utf8')).toBe(before)
    expect(r.output).toContain('canary PASS')
    expect((await f.run(true, f.extra)).status).toBe(0)
  })
  it('keeps the old registration when replacement build fails', async () => {
    const f = retiredFixture('build'), before = readFileSync(join(f.profile, 'package.json'), 'utf8')
    const r = await f.run(false, f.extra)
    expect(r.status).not.toBe(0)
    expect(readFileSync(join(f.profile, 'package.json'), 'utf8')).toBe(before)
    expect(r.calls.some(c => c.includes('record') || c.includes('schedule-exit'))).toBe(false)
  })
  it('rejects an undeployed replacement target or custom patch before any command', async () => {
    const f = retiredFixture()
    const bad = await f.run(true, ['--replace', `${f.oldName}=@khorsheed/dsh-absent`])
    expect(bad.status).not.toBe(0); expect(bad.calls).toEqual([])
    writeFileSync(join(f.profile, 'cordis.patch.yml'), `name: '${f.oldName}'\n`)
    const custom = await f.run(true, f.extra)
    expect(custom.status).not.toBe(0); expect(custom.calls).toEqual([])
  })

  it('refuses a HEAD that differs from local main even with the dirty-source override', async () => {
    const f = fixture(), r = await f.run(true, ['--allow-uncommitted'], { GIT_HEAD: 'feature-head', GIT_MAIN: 'main-head' })
    expect(r.status).not.toBe(0)
    expect(r.output).toContain('HEAD must equal local main')
    expect(r.output).toContain('--allow-uncommitted does not bypass this check')
    expect(r.calls.some(c => c[0] === 'pnpm' || c[0] === 'npx')).toBe(false)
  })
  it('refuses dirty package sources by default and allows only the explicit emergency override', async () => {
    const env = { GIT_STATUS: ' M packages/demo/src/index.ts' }
    const blocked = await fixture().run(true, [], env)
    expect(blocked.status).not.toBe(0)
    expect(blocked.output).toContain('refusing uncommitted deployment sources')
    expect(blocked.output).toContain('packages/demo/src/index.ts')
    expect(blocked.output).toContain('--allow-uncommitted')
    expect(blocked.calls.some(c => c[0] === 'pnpm' || c[0] === 'npx')).toBe(false)

    const allowed = await fixture().run(true, ['--allow-uncommitted'], env)
    expect(allowed.status, allowed.output).toBe(0)
    expect(allowed.output).toContain('WARNING: --allow-uncommitted is set')
    expect(allowed.output).toContain('packages/demo/src/index.ts')
    expect(allowed.output).toContain('redeploy from clean local main')
  })

  it('reports refresh-only truthfully and never requests a restart', async () => {
    const f = fixture(), r = await f.run()
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('未重启'); expect(r.output).not.toContain('canary PASS'); expect(r.output).not.toContain('已上线')
    expect(r.calls.some(c => c[1]?.endsWith('cli.js') && c[2] === 'preflight')).toBe(true)
    expect(r.calls.some(c => c.includes('schedule-exit') || c.includes('plugin'))).toBe(false)
  })
  it.each([{ dependency: false, bundle: false }, { dependency: true, bundle: false }])('uses official add for missing registration: %j', async options => {
    const f = fixture(options), r = await f.run()
    expect(r.status, r.output).toBe(0)
    const add = r.calls.findIndex(c => c.includes('plugin'))
    expect(add).toBeGreaterThan(r.calls.findIndex(c => c.includes('--out')))
    expect(r.calls[add].slice(2, 6)).toEqual(['plugin', '--profile', 'web', 'add'])
    expect(r.calls[add].slice(6).every(c => c.endsWith('.tgz'))).toBe(true)
    expect(r.calls[add + 1]).toEqual(['pnpm', 'install'])
    expect(JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8')).dsh.profile.bundles).toContain('@khorsheed/dsh-demo')
  })
  it('packs and registers an official Host bundle without rescoping it', async () => {
    const f = fixture()
    const dir = join(f.harness, 'packages/experimental/client-ui-sidechat')
    mkdirSync(dir, { recursive: true })
    const pkg = {
      name: '@deepseek-ai/dsh-client-ui-sidechat', version: '0.3.0-alpha.1',
      scripts: { bundle: 'tsdown' },
      dependencies: { '@deepseek-ai/dsh-brand': '0.3.0-alpha.1', zod: '4.6.6' },
      dsh: { bundle: { patch: 'cordis.patch.yml' } },
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    const r = await f.run(true, ['--official-package', dir])
    expect(r.status, r.output).toBe(0)
    const manifest = JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8'))
    expect(manifest.dsh.profile.bundles).toContain(pkg.name)
    expect(manifest.dependencies[pkg.name]).toMatch(/^file:.*deepseek-ai-dsh-client-ui-sidechat-0\.3\.0-alpha\.1\+.*\.tgz$/)
    expect(manifest.dependencies['@khorsheed/dsh-client-ui-sidechat']).toBeUndefined()
    expect(r.calls.some(c => c[0] === 'pnpm' && c[1] === 'pack' && c.includes('--pack-destination'))).toBe(true)
    expect(r.calls.some(c => c[0] === 'git' && c[1] === '-C' && c[2] === f.harness && c.includes('status'))).toBe(true)
    expect(r.calls.some(c => c[0] === 'pnpm' && c[1] === '--filter' && c[2] === pkg.name && c.includes('tsc'))).toBe(true)
    expect(r.calls).toContainEqual(['pnpm', 'run', 'test', 'packages/experimental/client-ui-sidechat/tests'])
    const tarball = readdirSync(join(f.home, 'tarballs')).find(name => name.startsWith('deepseek-ai-dsh-client-ui-sidechat-') && name.endsWith('.tgz'))
    expect(JSON.parse(readFileSync(join(f.home, 'tarballs', tarball!), 'utf8'))).toEqual(pkg)
  })
  it.each(['add', 'registration', 'patch', 'installed-link'])('refuses %s failures before proof/restart, retains old artifact and releases lock', async failure => {
    const f = fixture({ bundle: false, failure }), r = await f.run()
    expect(r.status).not.toBe(0); expect(r.output).not.toContain('deploy-3080 OK')
    expect(r.calls.some(c => c.includes('record') || c.includes('schedule-exit'))).toBe(false)
    expect(existsSync(f.old)).toBe(true); expect(existsSync(join(f.home, 'state/deploy-3080.pid'))).toBe(false)
  })
  it('finds an existing broken link before any command or profile write', async () => {
    const f = fixture(); symlinkSync('absent', join(f.home, 'lost'))
    const before = readFileSync(join(f.profile, 'package.json'), 'utf8'), r = await f.run()
    expect(r.status).not.toBe(0); expect(r.calls).toEqual([])
    expect(readFileSync(join(f.profile, 'package.json'), 'utf8')).toBe(before)
  })
  it('does not auto-mount a new internal companion without a bundle', async () => {
    const r = await fixture({ dependency: false, bundle: false, selfMounting: false }).run()
    expect(r.status).not.toBe(0); expect(r.calls).toEqual([])
  })
  it('retains the update path for an existing dependency-only package', async () => {
    const r = await fixture({ bundle: false, selfMounting: false }).run()
    expect(r.status, r.output).toBe(0); expect(r.calls.some(c => c.includes('plugin'))).toBe(false)
  })
  it('reports canary success only on the restart path, and not when the guard refuses', async () => {
    const ok = await fixture({ failure: 'http-once' }).run(false);expect(ok.calls.filter(c=>c[0]==='curl')).toHaveLength(2); expect(ok.status, ok.output).toBe(0); expect(ok.output).toContain('已上线'); expect(ok.output).toContain('canary PASS')
    const f = fixture({ failure: 'gate' }), bad = await f.run(false)
    expect(bad.status).not.toBe(0); expect(bad.output).not.toContain('已上线'); expect(existsSync(f.old)).toBe(true)
    expect(existsSync(join(f.home, 'state/deploy-3080.pid'))).toBe(false)
  })
  it('leaves another live deploy lock untouched', async () => {
    const f = fixture(), lock = join(f.home, 'state/deploy-3080.pid'); writeFileSync(lock, String(process.pid))
    const r = await f.run(); expect(r.status).not.toBe(0); expect(r.calls).toEqual([]); expect(readFileSync(lock, 'utf8')).toBe(String(process.pid))
  })
  it('refuses a restart from inside a local-agent member before any command, naming the --no-restart path and the hand-off', async () => {
    const f = fixture(), r = await f.run(false, [], { DSH_LOCAL_AGENT_MEMBER: 'child-1', DSH_LOCAL_AGENT_ROOM: 'room-1' })
    expect(r.status).toBe(2)
    expect(r.calls).toEqual([])
    expect(r.output).toContain('local-agent member child-1 (room room-1)')
    expect(r.output).toContain('pnpm deploy:3080 --package packages/demo --no-restart')
    expect(r.output).toContain('coordinator or the human')
    expect(existsSync(join(f.home, 'state/deploy-3080.pid'))).toBe(false)
  })
  it('lets a member run --no-restart (pack + refresh + preflight, no restart)', async () => {
    const f = fixture(), r = await f.run(true, [], { DSH_LOCAL_AGENT_MEMBER: 'child-1' })
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('未重启')
    expect(r.calls.some(c => c[1]?.endsWith('cli.js') && c[2] === 'preflight')).toBe(true)
    expect(r.calls.some(c => c.includes('schedule-exit'))).toBe(false)
  })
  it('restarts unchanged when no member identity is set', async () => {
    const r = await fixture().run(false)
    expect(r.status, r.output).toBe(0)
    expect(r.output).not.toContain('refusing to restart')
    expect(r.calls.some(c => c[1]?.endsWith('cli.js') && c[2] === 'schedule-exit')).toBe(true)
  })
  it('omits --initiator by default (the guard routes to the caller session) and passes an explicit session id through', async () => {
    // The old default ($USER) routed every restart report to a session that
    // never exists — the report stayed pending until the next restart
    // overwrote it (silently lost). The flag must only appear on demand.
    const dflt = await fixture().run(false)
    expect(dflt.status, dflt.output).toBe(0)
    const scheduleExit = dflt.calls.find(c => c[1]?.endsWith('cli.js') && c[2] === 'schedule-exit')
    expect(scheduleExit, dflt.calls.map(c => c.join(' ')).join('\n')).toBeDefined()
    expect(scheduleExit).not.toContain('--initiator')
    // The preflight window is deliberately wider than the guard's 120s idle-machine
    // default — under multi-agent load a clean dry-run legitimately exceeds it.
    expect(scheduleExit!.slice(scheduleExit!.indexOf('--preflight-timeout-ms'))).toEqual(['--preflight-timeout-ms', '300000'])
    const named = await fixture().run(false, ['--initiator', 'session-abc'])
    expect(named.status, named.output).toBe(0)
    const namedExit = named.calls.find(c => c[1]?.endsWith('cli.js') && c[2] === 'schedule-exit')!
    expect(namedExit.slice(namedExit.indexOf('--initiator'))).toEqual(['--initiator', 'session-abc'])
  })

  // The watchdog pins its preflight runner by path+sha256; a deploy that
  // rebuilds ankh-guard's runner makes schedule-exit refuse, so the flow must
  // rebind through reconfigure with the live spec's own fields (2026-09-26).
  // A host-version cutover drifts the pinned install anchor (the CLI's
  // package.json carries the version) and gets the same refusal — same rebind
  // path (2026-09-27, the rc.1 → rc.2 cutover).
  function writeLaunchSpec(f: { home: string }, runnerContent: string, recordedSha: string, anchor?: { content: string; recordedSha: string }) {
    const runner = join(f.home, 'state/preflight-runner.js')
    writeFileSync(runner, runnerContent)
    let installAnchor: string = 'anchor/package.json'
    let preflightExtra = {}
    if (anchor !== undefined) {
      installAnchor = join(f.home, 'state/anchor-package.json')
      writeFileSync(installAnchor, anchor.content)
      preflightExtra = { installAnchorSha256: anchor.recordedSha }
    }
    writeFileSync(join(f.home, 'state/launch-spec.json'), JSON.stringify({ version: 1, active: {
      command: 'node harness/bin.js web', port: 3080, home: f.home,
      credentialRepo: 'harness-repo', harnessRoot: 'harness-root', profile: 'web',
      preflight: { surface: 'built', runnerPath: runner, runnerSha256: recordedSha, installAnchor, candidateProbeCommand: 'probe cmd', ...preflightExtra },
    } }))
    return runner
  }
  it('rotates mobile authority via guarded reconfigure and updates the candidate probe', async () => {
    const f = fixture()
    writeLaunchSpec(f, '// runner', createHash('sha256').update('// runner').digest('hex'))
    const path = join(f.home, 'state/launch-spec.json'), spec = JSON.parse(readFileSync(path, 'utf8'))
    spec.active.command = 'DSH_MOBILE_PUBLIC_ORIGIN=https://old-link.trycloudflare.com node cli.js web --trusted-host old-link.trycloudflare.com'
    spec.active.preflight.candidateProbeCommand = 'DSH_MOBILE_PUBLIC_ORIGIN=https://old-link.trycloudflare.com node cli.js web --dump-config'
    writeFileSync(path, JSON.stringify(spec))
    mkdirSync(join(f.root, 'packages/mobile'))
    writeFileSync(join(f.root, 'packages/mobile/package.json'), JSON.stringify({ name: '@khorsheed/dsh-mobile', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
    const r = await f.run(false, ['--package', 'packages/mobile', '--mobile-origin', 'https://new-link.trycloudflare.com'])
    expect(r.status, r.output).toBe(0)
    const cutover = r.calls.find(c => c[2] === 'reconfigure')!
    expect(cutover).toBeDefined()
    expect(cutover[cutover.indexOf('--start') + 1]).toBe(spec.active.command.replaceAll('old-link', 'new-link'))
    expect(cutover[cutover.indexOf('--candidate-probe-command') + 1]).toBe(spec.active.preflight.candidateProbeCommand.replaceAll('old-link', 'new-link'))
    expect(cutover).toContain('restore-previous')
    expect(r.calls.some(c => c[2] === 'schedule-exit')).toBe(false)
  })
  it('keeps schedule-exit when the bound runner is unchanged', async () => {
    const f = fixture()
    writeLaunchSpec(f, '// runner', createHash('sha256').update('// runner').digest('hex'))
    const r = await f.run(false)
    expect(r.status, r.output).toBe(0)
    expect(r.calls.some(c => c[2] === 'schedule-exit')).toBe(true)
    expect(r.calls.some(c => c[2] === 'reconfigure')).toBe(false)
  })
  it('keeps schedule-exit when runner and install anchor are both current', async () => {
    const f = fixture()
    const anchorSha = createHash('sha256').update('{"version":"0.1.7-rc.2"}').digest('hex')
    writeLaunchSpec(f, '// runner', createHash('sha256').update('// runner').digest('hex'), { content: '{"version":"0.1.7-rc.2"}', recordedSha: anchorSha })
    const r = await f.run(false)
    expect(r.status, r.output).toBe(0)
    expect(r.calls.some(c => c[2] === 'schedule-exit')).toBe(true)
    expect(r.calls.some(c => c[2] === 'reconfigure')).toBe(false)
  })
  it('rebinds through reconfigure when only the install anchor drifted (host-version cutover)', async () => {
    const f = fixture()
    writeLaunchSpec(f, '// runner', createHash('sha256').update('// runner').digest('hex'), { content: '{"version":"0.1.7-rc.2"}', recordedSha: 'deadbeef'.repeat(8) })
    const r = await f.run(false)
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('install anchor')
    expect(r.calls.some(c => c[2] === 'schedule-exit')).toBe(false)
    expect(r.calls.some(c => c[2] === 'reconfigure')).toBe(true)
  })
  it('rebinds through reconfigure with the live spec fields when the runner drifted, re-recording the credential first', async () => {
    const f = fixture()
    const runner = writeLaunchSpec(f, '// new runner build', 'deadbeef'.repeat(8))
    const r = await f.run(false)
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('rebinding the launch spec through reconfigure')
    expect(r.calls.some(c => c[2] === 'schedule-exit')).toBe(false)
    const records = r.calls.filter(c => c[1]?.endsWith('cli.js') && c[2] === 'record')
    const reconfigure = r.calls.find(c => c[1]?.endsWith('cli.js') && c[2] === 'reconfigure')
    expect(reconfigure, r.calls.map(c => c.join(' ')).join('\n')).toBeDefined()
    expect(records.length).toBeGreaterThanOrEqual(2) // step 4 plus the freshness re-record
    expect(r.calls.indexOf(reconfigure!)).toBeGreaterThan(r.calls.lastIndexOf(records.at(-1)!))
    expect(reconfigure).toContain('--on-failure'); expect(reconfigure).toContain('restore-previous')
    expect(reconfigure).toContain('--candidate-probe-command'); expect(reconfigure).toContain('probe cmd')
    expect(reconfigure).toContain('--preflight-runner'); expect(reconfigure).toContain(runner)
    expect(reconfigure!.slice(reconfigure!.indexOf('--start'))[1]).toBe('node harness/bin.js web')
  })
  it('refuses the drift rebind loudly when the live spec lacks a field reconfigure needs', async () => {
    const f = fixture()
    writeLaunchSpec(f, '// new runner build', 'deadbeef'.repeat(8))
    const spec = JSON.parse(readFileSync(join(f.home, 'state/launch-spec.json'), 'utf8'))
    delete spec.active.preflight.candidateProbeCommand
    writeFileSync(join(f.home, 'state/launch-spec.json'), JSON.stringify(spec))
    const r = await f.run(false)
    expect(r.status).not.toBe(0)
    expect(r.output).toContain('candidateProbeCommand')
    expect(r.calls.some(c => c[2] === 'reconfigure' || c[2] === 'schedule-exit')).toBe(false)
  })
})

/** A family bundle (packages/bundle) whose one member (packages/demo) currently sits in the profile as a standalone install. */
function familyFixture({ memberRegistered = true, bundleRegistered = true, memberPin = true, memberStash = true, coDeploy = false, memberOnly = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'deploy-family-')); roots.push(root)
  const home = join(root, 'home'), harness = join(root, 'harness'), profile = join(home, 'profiles/web'), bin = join(root, 'bin')
  for (const p of [profile, bin, join(home, 'state'), join(home, 'tarballs'), join(harness, 'apps/cli/lib'), join(root, 'packages/demo'), join(root, 'packages/bundle')]) mkdirSync(p, { recursive: true })
  const member = '@khorsheed/dsh-demo', bundleName = '@khorsheed/dsh-bundle'
  const memberManifest = { name: member, version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }
  const bundleSourceManifest = { name: bundleName, version: '1.0.0', dependencies: { [member]: 'workspace:*' }, dsh: { bundle: { patch: 'cordis.patch.yml', kind: 'family', members: [member] } } }
  const bundleDistManifest = { ...bundleSourceManifest, dependencies: { [member]: '^1.0.0' } } // as pack-dist rewrites it
  const memberOld = join(home, 'tarballs/khorsheed-dsh-demo-1.0.0+old.tgz'), bundleOld = join(home, 'tarballs/khorsheed-dsh-bundle-1.0.0+old.tgz')
  if (memberStash) writeFileSync(memberOld, JSON.stringify(memberManifest)) // the pin target must unpack to a real manifest
  writeFileSync(bundleOld, JSON.stringify(bundleDistManifest))
  writeFileSync(join(harness, 'apps/cli/lib/bin.js'), '// fixture')
  writeFileSync(join(root, 'packages/demo/package.json'), JSON.stringify(memberManifest))
  writeFileSync(join(root, 'packages/bundle/package.json'), JSON.stringify(bundleSourceManifest))
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { ...(memberRegistered ? { [member]: `file:${memberOld}` } : {}), ...(bundleRegistered ? { [bundleName]: `file:${bundleOld}` } : {}) },
    dsh: { profile: { bundles: [...(memberRegistered ? [member] : []), ...(bundleRegistered ? [bundleName] : [])] } },
  }))
  const pins = [...(memberPin ? [`  '${member}': 'file:${memberOld}'`] : []), ...(bundleRegistered ? [`  '${bundleName}': 'file:${bundleOld}'`] : [])]
  writeFileSync(join(profile, 'pnpm-workspace.yaml'), `overrides:\n${pins.join('\n')}${pins.length ? '\n' : ''}minimumReleaseAgeExclude:\n  - '@khorsheed/*'\n`)
  writeStubs(bin)
  return { root, home, profile, member, bundleName, memberOld, bundleOld, run() {
    // Bundle first, member second — proves the flow is safe in any --package order.
    const named = memberOnly ? ['--package', 'packages/demo'] : ['--package', 'packages/bundle', ...(coDeploy ? ['--package', 'packages/demo'] : [])]
    return runOrchestrator(root, [...named, '--no-restart'], { DSH_HOME: home, DSH_HARNESS: harness, PATH: bin, CALL_LOG: join(root, 'calls') })
  } }
}

describe('deploy 3080 family bundle member retreat', () => {
  it('retreats the member out of dependencies and the bundles roster while keeping its overrides pin', async () => {
    const f = familyFixture(), r = await f.run()
    expect(r.status, r.output).toBe(0)
    const manifest = JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8'))
    expect(Object.keys(manifest.dependencies)).toEqual(['@khorsheed/dsh-bundle'])
    expect(manifest.dependencies['@khorsheed/dsh-bundle']).toMatch(/file:.*khorsheed-dsh-bundle-1\.0\.0\+\d{10}\.tgz$/)
    expect(manifest.dsh.profile.bundles).toEqual(['@khorsheed/dsh-bundle'])
    const ws = readFileSync(join(f.profile, 'pnpm-workspace.yaml'), 'utf8')
    expect(ws).toContain(`  '${f.member}': 'file:${f.memberOld}'\n`) // the member pin stays, untouched
    expect(existsSync(f.memberOld)).toBe(true) // a member not co-named keeps its tarball (prune only touches named packages)
    // The member still resolves, but only inside the bundle's installed tree.
    expect(existsSync(join(f.profile, 'node_modules/@khorsheed/dsh-demo'))).toBe(false)
    expect(existsSync(join(f.profile, 'node_modules/@khorsheed/dsh-bundle/node_modules/@khorsheed/dsh-demo/package.json'))).toBe(true)
  })
  it('is idempotent: a repeated deploy logs the skip and keeps the retreated shape', async () => {
    const f = familyFixture()
    expect((await f.run()).status).toBe(0)
    rmSync(join(f.root, 'calls'), { force: true }) // per-run call log
    const r = await f.run()
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('nothing to retreat')
    const manifest = JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8'))
    expect(Object.keys(manifest.dependencies)).toEqual(['@khorsheed/dsh-bundle'])
    expect(manifest.dsh.profile.bundles).toEqual(['@khorsheed/dsh-bundle'])
    expect(readFileSync(join(f.profile, 'pnpm-workspace.yaml'), 'utf8')).toContain(`'${f.member}': 'file:${f.memberOld}'`)
  })
  it('co-named member packs first and retreats under its bundle, its pin refreshed to the fresh tarball', async () => {
    const f = familyFixture({ coDeploy: true }), r = await f.run()
    expect(r.status, r.output).toBe(0)
    // The member never goes through official add — it rides the bundle's tree.
    expect(r.calls.some(c => c.includes('plugin'))).toBe(false)
    const manifest = JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8'))
    expect(Object.keys(manifest.dependencies)).toEqual(['@khorsheed/dsh-bundle'])
    expect(manifest.dsh.profile.bundles).toEqual(['@khorsheed/dsh-bundle'])
    const pin = new RegExp(`'@khorsheed/dsh-demo': 'file:([^']*)'`).exec(readFileSync(join(f.profile, 'pnpm-workspace.yaml'), 'utf8'))![1]
    expect(pin).toMatch(/khorsheed-dsh-demo-1\.0\.0\+\d{10}\.tgz$/) // refreshed to this call's tarball
    expect(existsSync(pin)).toBe(true)
    expect(existsSync(f.memberOld)).toBe(false) // the co-named member's stale tarball is pruned after success
  })
  it('a member deployed alone under an already-registered bundle is a member update: retreated, never registered on its own', async () => {
    const f = familyFixture({ memberOnly: true }), r = await f.run()
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('is a member of the installed @khorsheed/dsh-bundle')
    // No official add: registering the member alone would mount its own patch rows at the profile root.
    expect(r.calls.some(c => c.includes('plugin'))).toBe(false)
    const manifest = JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8'))
    expect(Object.keys(manifest.dependencies)).toEqual(['@khorsheed/dsh-bundle'])
    expect(manifest.dsh.profile.bundles).toEqual(['@khorsheed/dsh-bundle'])
    const pin = new RegExp(`'@khorsheed/dsh-demo': 'file:([^']*)'`).exec(readFileSync(join(f.profile, 'pnpm-workspace.yaml'), 'utf8'))![1]
    expect(pin).toMatch(/khorsheed-dsh-demo-1\.0\.0\+\d{10}\.tgz$/) // refreshed to this call's tarball
  })
  it('first-installs the bundle through official plugin add while retreating the standalone member', async () => {
    const f = familyFixture({ bundleRegistered: false }), r = await f.run()
    expect(r.status, r.output).toBe(0)
    const add = r.calls.findIndex(c => c.includes('plugin'))
    expect(add).toBeGreaterThan(-1)
    expect(add).toBeGreaterThan(r.calls.findIndex(c => c.includes('--out'))) // registration after packing
    expect(r.calls[add].slice(2, 6)).toEqual(['plugin', '--profile', 'web', 'add'])
    expect(r.calls[add].some(c => c.includes('khorsheed-dsh-bundle-'))).toBe(true) // only the bundle registers
    expect(r.calls[add].some(c => c.includes('khorsheed-dsh-demo-'))).toBe(false)
    const manifest = JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8'))
    expect(Object.keys(manifest.dependencies)).toEqual(['@khorsheed/dsh-bundle'])
    expect(manifest.dsh.profile.bundles).toEqual(['@khorsheed/dsh-bundle'])
    expect(readFileSync(join(f.profile, 'pnpm-workspace.yaml'), 'utf8')).toContain(`'${f.member}': 'file:${f.memberOld}'`)
  })
  it('skips and logs a member the profile never carried', async () => {
    const f = familyFixture({ memberRegistered: false }), r = await f.run()
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('@khorsheed/dsh-demo is not in the profile manifest — nothing to retreat')
    expect(Object.keys(JSON.parse(readFileSync(join(f.profile, 'package.json'), 'utf8')).dependencies)).toEqual(['@khorsheed/dsh-bundle'])
  })
  it('restores a missing member pin from the newest stashed tarball, inside the overrides block', async () => {
    const f = familyFixture({ memberRegistered: false, memberPin: false }), r = await f.run()
    expect(r.status, r.output).toBe(0)
    expect(r.output).toContain('restored missing overrides pin for family member @khorsheed/dsh-demo')
    const ws = readFileSync(join(f.profile, 'pnpm-workspace.yaml'), 'utf8')
    const block = ws.slice(ws.indexOf('overrides:'), ws.indexOf('minimumReleaseAgeExclude:'))
    expect(block).toContain(`  '${f.member}': 'file:${f.memberOld}'`)
  })
  it('refuses before the profile install when a member has neither a pin nor a stashed tarball', async () => {
    const f = familyFixture({ memberRegistered: false, memberPin: false, memberStash: false }), r = await f.run()
    expect(r.status).not.toBe(0)
    expect(r.output).toContain('family member @khorsheed/dsh-demo has no overrides pin')
    expect(r.calls.some(c => c.includes('install'))).toBe(false)
    expect(existsSync(f.bundleOld)).toBe(true) // previous artifact retained on the failure path
  })
})
