#!/usr/bin/env tsx
/**
 * sync-icon-artwork: regenerate each package's self-owned icon module
 * (`packages/<pkg>/src/client/icons.tsx`) from the upstream ui-primitives
 * artwork, so client bundles carry the rc.1 glyphs inline.
 *
 * Why this exists: the 0.1.5 and rc.1 host lines share NO icon export name —
 * 0.1.5 carries pixel suffixes (`IconCheckOutline16`), rc.1 carries weight
 * suffixes (`IconCheckOutlineMedium`) — so an externalized import of the rc.1
 * name resolves to undefined on 0.1.5 and the slot crashes with React #130
 * (observed on session header actions / chat nodes, 2026-09-26). Inlining the
 * artwork is the dsh-client-store answer: pure SVG, no cross-plugin runtime
 * identity, a per-bundle copy is behavior-identical. The npm artifact ships
 * no `src/`, so the `./src/*` subpath cannot supply it at build time; the
 * artwork is instead flattened from the harness checkout (DSH_HARNESS) into a
 * committed per-package module — never hand-edit those files.
 *
 * Usage: tsx scripts/sync-icon-artwork.mts [--check] [--package <dir>]
 *   (no flag)  rewrite every packages/<pkg>/src/client/icons.tsx in place
 *   --check    verify all generated modules are current; exit 1 on drift
 *   --package  only this package directory (e.g. local-agent): when the
 *              harness moved on and another package's icons no longer
 *              exist upstream, one package can still be regenerated
 *
 * DSH_HARNESS (default ~/code/deepseek-harness) locates the upstream source:
 * packages/client/ui-primitives/src/client/icons/{index.tsx,shared-artwork.tsx}
 * (src/icons on older host lines). When the host uses productIcon factories, artwork.ts supplies the symbol
 * geometry, stroke values, default size and aspect ratio instead.
 * @module dsh-plugins/scripts
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

/* ---------------- upstream parsing ---------------- */

/** One flattened artwork: the svg JSX block plus its own size default. */
export interface ArtworkSource {
  readonly sizeDefault: number
  readonly svg: string
}

/** A weight wrapper: which artwork it renders and with which stroke constant. */
interface WrapperSource {
  readonly artwork: string
  readonly strokeConst: string
}

export interface UpstreamIcons {
  /** Every artwork const across index.tsx and shared-artwork.tsx. */
  readonly artworks: ReadonlyMap<string, ArtworkSource>
  /** Every exported `Icon*` wrapper. */
  readonly wrappers: ReadonlyMap<string, WrapperSource>
  /** Stroke constant values (`ICON_REGULAR_STROKE` → 1, …). */
  readonly strokeValues: ReadonlyMap<string, string>
  /** `SHIELD_OUTLINE_PATH` and similar shared path consts, name → literal. */
  readonly pathConsts: ReadonlyMap<string, string>
  /** Upstream provenance for generated headers (package version + HEAD). */
  readonly origin: string
  /**
   * Wrappers whose artwork has a shape this script cannot flatten (e.g. a
   * hook-using component), icon → artwork. Harmless until a package uses
   * one; rendering it fails loud then.
   */
  readonly unflattenable?: ReadonlyMap<string, string>
}

const WRAPPER_RE = /export const (Icon\w+) = \(props: IconProps\) => \(\s*\n\s*<(\w+Artwork) \{\.\.\.props\} strokeWidth=\{(ICON_\w+_STROKE)\} \/>\s*\n\)/g
const ARTWORK_RE = /const (\w+Artwork) = \(\{ size = (\d+), className(?:, strokeWidth)? \}: \w+\) => \(\s*\n([\s\S]*?)\n\)\n/g
const COMPOSITE_RE = /const (\w+Artwork) = \(props: \w+\) => \(\s*\n\s*<(\w+Artwork) \{\.\.\.props\} size=\{props\.size \?\? (\d+)\} \/>\s*\n\)/g
/** The rc.3 composite shape: `({ size = N, ...rest }) => (<Inner size={size} {...rest} />)`. */
const COMPOSITE_REST_RE = /const (\w+Artwork) = \(\{ size = (\d+), \.\.\.rest \}: \w+\) => \(\s*\n\s*<(\w+Artwork) size=\{size\} \{\.\.\.rest\} \/>\s*\n\)/g
const STROKE_CONST_RE = /export const (ICON_\w+_STROKE) = ([\d.]+)/g
const PATH_CONST_RE = /export const ([A-Z][A-Z0-9_]+_PATH) = ('[^']*')/g

/**
 * Parse the upstream icons module pair into wrappers, artworks, and consts.
 * Throws on an unrecognized shape rather than emitting a partial extraction —
 * the upstream module is uniform by convention, and a silent miss would
 * surface only as a broken bundle.
 * @param indexSource - icons/index.tsx source text.
 * @param sharedSource - icons/shared-artwork.tsx source text.
 * @param origin - provenance string for generated headers.
 * @returns the parsed upstream picture.
 */
export function parseUpstreamIcons(indexSource: string, sharedSource: string, origin: string): UpstreamIcons {
  const strokeValues = new Map<string, string>()
  for (const m of indexSource.matchAll(STROKE_CONST_RE)) strokeValues.set(m[1]!, m[2]!)
  if (strokeValues.size === 0) throw new Error('sync-icon-artwork: no ICON_*_STROKE constants found upstream — the module shape changed')
  const pathConsts = new Map<string, string>()
  for (const m of indexSource.matchAll(PATH_CONST_RE)) pathConsts.set(m[1]!, m[2]!)

  const artworks = new Map<string, ArtworkSource>()
  for (const source of [indexSource, sharedSource]) {
    for (const m of source.matchAll(ARTWORK_RE)) {
      artworks.set(m[1]!, { sizeDefault: Number(m[2]), svg: m[3]! })
    }
  }
  // Composite artworks (an artwork rendering another with a size override):
  // flatten eagerly — resolve to the inner artwork carrying the override.
  for (const source of [indexSource, sharedSource]) {
    for (const m of source.matchAll(COMPOSITE_RE)) {
      const inner = artworks.get(m[2]!)
      if (inner === undefined) throw new Error(`sync-icon-artwork: composite artwork ${m[1]} references unknown ${m[2]}`)
      artworks.set(m[1]!, { sizeDefault: Number(m[3]), svg: inner.svg })
    }
    for (const m of source.matchAll(COMPOSITE_REST_RE)) {
      const inner = artworks.get(m[3]!)
      if (inner === undefined) throw new Error(`sync-icon-artwork: composite artwork ${m[1]} references unknown ${m[3]}`)
      artworks.set(m[1]!, { sizeDefault: Number(m[2]), svg: inner.svg })
    }
  }

  const wrappers = new Map<string, WrapperSource>()
  const expectedArtworks = new Set<string>()
  for (const m of indexSource.matchAll(WRAPPER_RE)) {
    wrappers.set(m[1]!, { artwork: m[2]!, strokeConst: m[3]! })
    expectedArtworks.add(m[2]!)
  }
  if (wrappers.size === 0 && !indexSource.includes(' = productIcon(')) throw new Error('sync-icon-artwork: no Icon* wrappers found upstream — the module shape changed')
  // An artwork shape the parser cannot flatten only matters to a package that
  // uses its icon: set the wrapper aside, and fail loud when one is rendered.
  const unflattenable = new Map<string, string>()
  for (const [icon, wrapper] of wrappers) {
    if (artworks.has(wrapper.artwork)) continue
    if (!new RegExp(`const ${wrapper.artwork} = `).test(indexSource + sharedSource)) {
      throw new Error(`sync-icon-artwork: wrapper references artwork ${wrapper.artwork}, found in neither icons module`)
    }
    unflattenable.set(icon, wrapper.artwork)
    wrappers.delete(icon)
  }
  return { artworks, wrappers, strokeValues, pathConsts, origin, ...unflattenable.size === 0 ? {} : { unflattenable } }
}

/* ---------------- rendering ---------------- */

/** The props interface every generated module carries (upstream-aligned). */
const ICON_PROPS = `/** Shared props for every product icon component (mirrors the upstream IconProps). */
export interface IconProps {
  /** Square edge in px; defaults to the glyph's own drawn size. */
  size?: number | undefined
  /** Extra class for layout placement; color rides currentColor. */
  className?: string | undefined
}`

/**
 * Flatten one wrapper+artwork pair into a self-contained component: the
 * stroke constant becomes a literal, the artwork's size default survives,
 * and shared path consts are reported back through `usedConsts`.
 * @param upstream - the parsed upstream picture.
 * @param name - the exported icon name (e.g. IconCheckOutlineMedium).
 * @param usedConsts - accumulator for shared path consts the svg references.
 * @returns the component source.
 */
export function renderIconComponent(upstream: UpstreamIcons, name: string, usedConsts: Set<string>): string {
  const wrapper = upstream.wrappers.get(name)
  const shape = upstream.unflattenable?.get(name)
  if (shape !== undefined) {
    throw new Error(`sync-icon-artwork: ${name}'s artwork ${shape} has a shape this script cannot flatten — extend parseUpstreamIcons`)
  }
  if (wrapper === undefined) {
    throw new Error(`sync-icon-artwork: no upstream icon named ${name} — the harness checkout's ui-primitives does not export it`)
  }
  const artwork = upstream.artworks.get(wrapper.artwork)!
  const stroke = upstream.strokeValues.get(wrapper.strokeConst)!
  let svg = artwork.svg.replaceAll('vector-effect=', 'vectorEffect=')
  if (svg.includes('strokeWidth={strokeWidth}')) svg = svg.replace('strokeWidth={strokeWidth}', `strokeWidth={${stroke}}`)
  for (const constName of upstream.pathConsts.keys()) {
    if (svg.includes(`{${constName}}`)) usedConsts.add(constName)
  }
  return `export const ${name} = ({ size = ${artwork.sizeDefault}, className }: IconProps) => (\n${svg}\n)`
}

/**
 * Render one package's self-owned icon module.
 * @param upstream - the parsed upstream picture.
 * @param packageName - the owning package (for the header only).
 * @param names - the icon names this package uses.
 * @returns the complete icons.tsx source.
 */
export function renderIconModule(upstream: UpstreamIcons, packageName: string, names: readonly string[]): string {
  const sorted = [...new Set(names)].sort()
  const usedConsts = new Set<string>()
  const components = sorted.map(name => renderIconComponent(upstream, name, usedConsts))
  const consts = [...usedConsts].sort().map(name => `const ${name} = ${upstream.pathConsts.get(name)!}`)
  return [
    '/**',
    ` * Generated by scripts/sync-icon-artwork.mts from @deepseek-ai/dsh-client-ui-primitives`,
    ` * (${upstream.origin}) — do not edit by hand. The 0.1.5 and rc.1 host lines`,
    ` * share no icon export name, so the rc.1 artwork is inlined here: pure SVG,`,
    ` * no host runtime identity, identical on every line. Re-run the generator`,
    ` * after adding an icon import or bumping the harness checkout.`,
    ' *',
    ` * @module ${packageName}/client`,
    ' */',
    '',
    ICON_PROPS,
    '',
    ...consts.flatMap(c => [c, '']),
    ...components.flatMap(c => [c, '']),
  ].join('\n')
}

export interface ProductArtworkCatalog {
  readonly ICON_ARTWORK: Readonly<Record<string, { readonly size: number; readonly aspect?: readonly [number, number] }>>
  readonly ICON_SYMBOLS: Readonly<Record<string, string>>
}

const PRODUCT_WRAPPER_RE = /export const (Icon\w+) = productIcon\('([^']+)', '(regular|medium)'\)/g

/** Fill productIcon wrappers from the host's complete symbol catalog (the current artwork.ts format). */
export function mergeProductArtwork(upstream: UpstreamIcons, catalog: ProductArtworkCatalog, indexSource = ''): UpstreamIcons {
  for (const match of indexSource.matchAll(PRODUCT_WRAPPER_RE)) {
    const [, name, glyph, weight] = match
    upstream.wrappers.set(name!, {
      artwork: `dsw-icon-${glyph}-${weight}`,
      strokeConst: weight === 'regular' ? 'ICON_REGULAR_STROKE' : 'ICON_MEDIUM_STROKE',
    })
  }
  for (const [name, wrapper] of upstream.wrappers) {
    if (upstream.artworks.has(wrapper.artwork)) continue
    const match = /^Icon(.+)(Regular|Medium)$/.exec(name)
    if (match === null) continue
    const weight = match[2]!.toLowerCase()
    const symbol = wrapper.artwork.startsWith('dsw-icon-')
      ? wrapper.artwork
      : `dsw-icon-${match[1]!.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()}-${weight}`
    const glyph = symbol.slice('dsw-icon-'.length, -`-${weight}`.length)
    const svg = catalog.ICON_SYMBOLS[symbol]
    const artwork = catalog.ICON_ARTWORK[glyph]
    if (svg === undefined || artwork === undefined) throw new Error(`sync-icon-artwork: ${name} has no artwork in the host's product catalog`)
    const width = artwork.aspect === undefined ? 'size' : `(size * ${artwork.aspect[0]}) / ${artwork.aspect[1]}`
    const reactSvg = svg.replace(/\s((?:stroke|fill|clip)-[a-z-]+)=/g, (_match, attribute: string) =>
      ` ${attribute.replace(/-([a-z])/g, (_dash, letter: string) => letter.toUpperCase())}=`)
    const sizedSvg = reactSvg.replace(/^<svg\b/, `<svg width={${width}} height={size} className={className} data-icon="${symbol}" aria-hidden="true"`)
    upstream.wrappers.set(name, { ...wrapper, artwork: symbol })
    upstream.artworks.set(symbol, { sizeDefault: artwork.size, svg: sizedSvg })
  }
  return upstream
}

/* ---------------- usage collection ---------------- */

const GENERATED_MODULE_IMPORT_RE = /import\s*(type\s+)?\{([^}]*)\}\s*from\s*'(?:\.\/|\.\.\/)+icons\.tsx'/g
const PRIMITIVES_IMPORT_RE = /import\s*(type\s+)?\{([^}]*)\}\s*from\s*'@deepseek-ai\/dsh-client-ui-primitives'/g

/** Icon* value names one import statement brings in (type-only excluded). */
function importedIconNames(statement: RegExpMatchArray): string[] {
  // A whole-statement `import type` is erased at build time — nothing to inline.
  if (statement[1] !== undefined) return []
  const names: string[] = []
  for (const spec of statement[2]!.split(',')) {
    const name = spec.trim().replace(/^type\s+/, '')
    // IconProps is a type the generated module always exports; it needs no artwork.
    if (/^Icon[A-Z]/.test(name) && name !== 'IconProps') names.push(name)
  }
  return names
}

/**
 * Collect the icon names one package's client sources import from the
 * generated relative icons module (`./icons.tsx`, `../icons.tsx`, any depth;
 * the hand-written `icons-local.tsx` companion is deliberately excluded).
 * Call sites switched to the relative module in the self-owning migration, so
 * the primitives root is the wrong place to look — an Icon* value import from
 * ui-primitives is a regression (undefined on the 0.1.5 line, React #130) and
 * throws on sight instead of being counted.
 * @param packageDir - the package directory.
 * @returns the sorted icon names in use.
 */
export function collectIconUsage(packageDir: string): string[] {
  const used = new Set<string>()
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { walk(path); continue }
      if (!/\.tsx?$/.test(entry.name)) continue
      const text = readFileSync(path, 'utf8')
      for (const m of text.matchAll(PRIMITIVES_IMPORT_RE)) {
        const forbidden = importedIconNames(m)
        if (forbidden.length > 0) {
          throw new Error(`sync-icon-artwork: ${path} imports ${forbidden.join(', ')} from ui-primitives — switch the specifier to the generated ./icons module (rc.1 names are undefined on the 0.1.5 host line)`)
        }
      }
      for (const m of text.matchAll(GENERATED_MODULE_IMPORT_RE)) {
        for (const name of importedIconNames(m)) used.add(name)
      }
    }
  }
  walk(join(packageDir, 'src', 'client'))
  return [...used].sort()
}

/* ---------------- main ---------------- */

export const GENERATED_MARKER = 'Generated by scripts/sync-icon-artwork.mts'

function harnessOrigin(harness: string): string {
  const pkgPath = join(harness, 'packages/client/ui-primitives/package.json')
  const version = JSON.parse(readFileSync(pkgPath, 'utf8')).version as string
  let head = 'unknown'
  try { head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: harness, encoding: 'utf8' }).trim() } catch { /* provenance only */ }
  return `v${version}, harness ${head}`
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check')
  const only = process.argv.includes('--package') ? process.argv[process.argv.indexOf('--package') + 1]?.replace(/^packages\//u, '').replace(/\/$/u, '') : undefined
  const repoRoot = new URL('..', import.meta.url).pathname
  const harness = process.env['DSH_HARNESS'] ?? join(homedir(), 'code/deepseek-harness')
  const iconsDir = [
    join(harness, 'packages/client/ui-primitives/src/client/icons'),
    join(harness, 'packages/client/ui-primitives/src/icons'),
  ].find(path => existsSync(join(path, 'index.tsx')))
  if (iconsDir === undefined) {
    throw new Error(`sync-icon-artwork: harness checkout not found at ${harness} — set DSH_HARNESS to a deepseek-harness clone`)
  }
  const productPath = join(iconsDir, 'artwork.ts')
  const product = existsSync(productPath)
    ? await import(pathToFileURL(productPath).href) as ProductArtworkCatalog & { readonly ICON_REGULAR_STROKE: number; readonly ICON_MEDIUM_STROKE: number }
    : undefined
  const sharedSource = readFileSync(join(iconsDir, 'shared-artwork.tsx'), 'utf8')
  const indexSource = readFileSync(join(iconsDir, 'index.tsx'), 'utf8')
  const upstream = parseUpstreamIcons(
    product === undefined ? indexSource : `${indexSource}\nexport const ICON_REGULAR_STROKE = ${product.ICON_REGULAR_STROKE}\nexport const ICON_MEDIUM_STROKE = ${product.ICON_MEDIUM_STROKE}\n`,
    sharedSource,
    harnessOrigin(harness),
  )
  if (product !== undefined) mergeProductArtwork(upstream, product, indexSource)

  const packagesRoot = join(repoRoot, 'packages')
  const stale: string[] = []
  for (const dir of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!dir.isDirectory() || !existsSync(join(packagesRoot, dir.name, 'package.json'))) continue
    if (only !== undefined && dir.name !== only) continue
    const packageDir = join(packagesRoot, dir.name)
    const packageName = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')).name as string
    const icons = collectIconUsage(packageDir)
    const target = join(packageDir, 'src', 'client', 'icons.tsx')
    if (icons.length === 0) {
      // A package that stopped using icons keeps no generated shell.
      if (existsSync(target) && readFileSync(target, 'utf8').includes(GENERATED_MARKER)) {
        throw new Error(`sync-icon-artwork: ${packageName} no longer imports the generated icons module — delete ${relative(repoRoot, target)} by hand`)
      }
      continue
    }
    if (existsSync(target) && !readFileSync(target, 'utf8').includes(GENERATED_MARKER)) {
      throw new Error(`sync-icon-artwork: ${relative(repoRoot, target)} exists without the generated marker — move its hand-written icons first (the canvas icons-local.tsx precedent)`)
    }
    const content = renderIconModule(upstream, packageName, icons)
    if (check) {
      if (!existsSync(target) || readFileSync(target, 'utf8') !== content) stale.push(relative(repoRoot, target))
      continue
    }
    mkdirSync(dirname(target), { recursive: true })
    if (existsSync(target) && readFileSync(target, 'utf8') === content) {
      console.log(`sync-icon-artwork: ${packageName} unchanged (${icons.length} icon(s))`)
      continue
    }
    writeFileSync(target, content)
    console.log(`sync-icon-artwork: ${packageName} ← ${icons.length} icon(s)`)
  }
  if (check && stale.length > 0) {
    console.error(`sync-icon-artwork: ${stale.length} stale generated module(s):\n  ${stale.join('\n  ')}\nrun tsx scripts/sync-icon-artwork.mts to regenerate`)
    process.exitCode = 1
  } else if (check) {
    console.log('sync-icon-artwork: all generated icon modules current')
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].split('/').pop()!)
if (isMain) await main()
