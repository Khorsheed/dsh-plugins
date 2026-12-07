import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { familySpecsFor, loadWorkspaceVersions, packDist, type PackageJson } from '../scripts/pack-dist.ts'

export interface ScaffoldPackageInstall {
  readonly home: string
  readonly overlayPath: string
  readonly installAnchors: readonly string[]
  close(): void
}

export function installPackagesForScaffold(harness: string, requestedDirs: readonly string[]): ScaffoldPackageInstall {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const packagesRoot = join(root, 'packages')
  const versions = loadWorkspaceVersions(packagesRoot)
  const byName = new Map<string, string>()
  for (const dir of readdirSync(packagesRoot)) {
    const manifestPath = join(packagesRoot, dir, 'package.json')
    if (!existsSync(manifestPath)) continue
    const pkg = JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageJson
    byName.set(pkg.name, join(packagesRoot, dir))
  }
  const packageDirs: string[] = []
  const seen = new Set<string>()
  const queue = [...requestedDirs]
  for (const packageDir of queue) {
    if (seen.has(packageDir)) continue
    seen.add(packageDir)
    packageDirs.push(packageDir)
    const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as PackageJson
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      const sibling = byName.get(name)
      if (sibling !== undefined) queue.push(sibling)
    }
    for (const name of Object.keys(pkg.peerDependencies ?? {})) {
      if ((pkg.peerDependenciesMeta?.[name] as { optional?: boolean } | undefined)?.optional === true) continue
      const sibling = byName.get(name)
      if (sibling !== undefined) queue.push(sibling)
    }
  }

  const world = mkdtempSync(join(tmpdir(), 'dsh-plugin-scaffold-'))
  try {
    const home = join(world, 'home')
    const artifactHome = join(home, 'profiles/scaffold/node_modules/.acceptance')
    mkdirSync(artifactHome, { recursive: true })
    const dependencies: Record<string, string> = {}
    const overrides: Record<string, string> = {}
    const patches: string[] = []
    for (const packageDir of packageDirs) {
      const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as PackageJson
      const tarball = packDist({ packageDir, outDir: artifactHome, scope: '@khorsheed', version: pkg.version, family: familySpecsFor(pkg, versions) })
      dependencies[pkg.name] = `file:${tarball}`
      overrides[pkg.name] = `file:${tarball}`
      patches.push(readFileSync(join(packageDir, 'cordis.patch.yml'), 'utf8'))
    }
    for (const group of readdirSync(join(harness, 'packages'), { withFileTypes: true })) {
      if (!group.isDirectory()) continue
      for (const dir of readdirSync(join(harness, 'packages', group.name), { withFileTypes: true })) {
        if (!dir.isDirectory()) continue
        const packageDir = join(harness, 'packages', group.name, dir.name)
        const manifestPath = join(packageDir, 'package.json')
        if (!existsSync(manifestPath)) continue
        const { name } = JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageJson
        overrides[name] = `link:${packageDir}`
      }
    }
    for (const dir of readdirSync(join(harness, 'vendor'), { withFileTypes: true })) {
      if (!dir.isDirectory()) continue
      const packageDir = join(harness, 'vendor', dir.name)
      const manifestPath = join(packageDir, 'package.json')
      if (!existsSync(manifestPath)) continue
      const { name } = JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageJson
      overrides[name] = `link:${packageDir}`
    }
    writeFileSync(join(artifactHome, 'package.json'), `${JSON.stringify({ name: 'dsh-plugin-scaffold-acceptance', private: true, dependencies }, null, 2)}\n`)
    writeFileSync(join(artifactHome, 'pnpm-workspace.yaml'), `packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\noverrides:\n${Object.entries(overrides).map(([name, target]) => `  ${JSON.stringify(name)}: ${JSON.stringify(target)}`).join('\n')}\n`)
    const overlayPath = join(artifactHome, 'acceptance.patch.yml')
    writeFileSync(overlayPath, patches.join('\n'))
    execFileSync('pnpm', ['install', '--ignore-scripts'], { cwd: artifactHome, stdio: 'inherit' })
    return {
      home, overlayPath, installAnchors: [join(artifactHome, 'package.json')],
      close: () => { rmSync(world, { recursive: true, force: true }) },
    }
  } catch (error) {
    rmSync(world, { recursive: true, force: true })
    throw error
  }
}
