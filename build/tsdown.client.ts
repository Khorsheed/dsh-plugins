/**
 * Shared tsdown preset for UI plugin client bundles. Emits a closure-factory
 * artifact: the bundle calls window.__ModuleLoader__.load({id, factory, meta})
 * and resolves externals through the injected require (loader module table —
 * cordis DI entities, no globals, no import map). CSS Modules are compiled by
 * lightningcss inside the bundle: importing `x.module.css` yields the hashed
 * class map, while each output chunk exposes its stylesheets through deferred
 * metadata. The host owns insertion, isolation and removal of those styles.
 * The virtual loader registers each real stylesheet as a watch dependency.
 */
import { randomBytes } from 'node:crypto'
import { readFile, stat, utimes } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, relative, resolve as resolvePath, sep } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Rolldown, type TsdownPlugin, type UserConfig } from 'tsdown'
import { transform } from 'lightningcss'
import { PLATFORM_MODULES } from './web/src/platform.ts'

/**
 * Virtual-id wrapper keeping module CSS away from tsdown's own css pipeline
 * (which requires @tsdown/css). The suffix matters: tsdown's guard matches ids
 * ending in `.css`, so the virtual id must not.
 */
const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'

/**
 * Contract layers and pure folds a client bundle may inline: browser-safe
 * values with no runtime identity to share (no Symbol/instanceof/singleton state).
 * Everything else under @deepseek-ai/* is either a module-table entry
 * (external) or a leak the purity gate rejects. Matches the host builder's
 * list, including its pure working-directory selector.
 */
export const INLINE_SAFE = /^(?:@deepseek-ai\/dsh-(?:file-reference|fs-patch|session|llm|tools|brand|error|official-bundles|deque|output-retention|typert-protocol|util-code-language|util-crypto|util-text-search|util-time|util-values|util-workspace-path)(?:\/|$)|@deepseek-ai\/dsh-util-file-drag$|@deepseek-ai\/dsh-token-meter\/client$|@deepseek-ai\/dsh-commands\/builtin$|@deepseek-ai\/dsh-native-command\/types$|@deepseek-ai\/dsh-host-open-in-app\/shared$|@deepseek-ai\/dsh-plugin-manager\/(?:grammar|registry)$|@deepseek-ai\/dsh-plugin-market-index\/source$|@deepseek-ai\/dsh-agent-preset-registry\/display$|@deepseek-ai\/dsh-api-workspace-controller\/default-workspace$|@deepseek-ai\/dsh-api-session-controller\/client\/directories$|@deepseek-ai\/dsh-spill-policy\/notice$)/

/**
 * Vendored framework libraries: rescoped into @deepseek-ai, so the gate below
 * would read them as plugin packages. They carry no cross-plugin runtime
 * identity to share — the framework itself is a platform module (external),
 * while these are ordinary libraries a browser bundle inlines.
 */
const VENDORED_LIBRARY = /^@deepseek-ai\/(cosmokit|schemastery)(\/|$)/

/** Generated descriptor/codec contribution with no shared runtime identity. */
const GENERATED_REMOTE = /^@deepseek-ai\/dsh-[a-z0-9]+(?:-[a-z0-9]+)*\/remote$/

/**
 * The 0.2.1 typert generator's client artifact value-imports this lazy
 * descriptor assembler (caller-supplied Zod, no runtime imports, per-call
 * instances — the module's own docblock pins the purity premise). Pinned by
 * exact subpath: the package root carries the protocol runtime.
 */
const TYPERT_REMOTE_INFO = /^@deepseek-ai\/dsh-typert-protocol\/remote-info$/

/**
 * Pure display folds a host package publishes exactly so browser bundles inline
 * them (the module's own docblock says so: no imports, no runtime identity).
 * Pinned by exact subpath — the package ROOT stays forbidden: its main module
 * carries host runtime state (the preset roster's live mounts).
 */
const INLINE_PURE_FOLD = /^@deepseek-ai\/dsh-agent-preset-registry\/display$/

/**
 * Workspace mode replaces an empty config array with the root defaults. A
 * falsey entry instead removes this package before entry resolution.
 */
const SKIP_WORKSPACE_BUILD: UserConfig = { entry: '' }

const hostPlatformPath = join(process.env['DSH_HARNESS'] ?? join(homedir(), 'code/deepseek-harness'), 'packages/client/web/src/platform.ts')
const hostPlatform = existsSync(hostPlatformPath)
  ? (await import(pathToFileURL(hostPlatformPath).href) as { readonly PLATFORM_MODULES: readonly string[] }).PLATFORM_MODULES
  : PLATFORM_MODULES

/** Externals resolved from the target host's loader module table. */
export const CLIENT_EXTERNALS: readonly string[] = [...hostPlatform]

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Rebase a physical lib-relative source onto a browser URL that mirrors the repository directories. */
function browserSourcePath(source: string, sourcemapPath: string): string {
  if (!source.startsWith('.')) return source
  const physicalSource = resolvePath(dirname(sourcemapPath), source)
  const repositoryPath = relative(REPOSITORY_ROOT, physicalSource).split(sep).join('/')
  return repositoryPath.startsWith('packages/') ? `../../../${repositoryPath}` : source
}

/**
 * Build the tsdown config for one UI plugin package: the node-half lib build
 * plus the browser client bundle. Client packages emit both halves during the
 * Client pass by default; packages needed for Host reflection may opt into the
 * earlier Host pass. A package-level tsdown.config.ts REPLACES the root
 * workspace layout, so the lib half must be restated here — dropping it leaves
 * the package without lib/index.js and the host Loader cannot import its node
 * half.
 * @param id - plugin id (package name), stamped into the __ModuleLoader__.load
 * handoff and onto the injected style tags.
 * @param libEntry - node-half entries, spelled at the call site so the
 * package-invariants gate can see `lib/types/invariant.js` in each package's
 * own tsdown.config.ts (a preset-side glob hides it from the mechanical check).
 * @param options - phase placement, lib overrides, and companion Node configs.
 * @returns ENV-selected tsdown config for the current build face.
 */
export function clientBundle(
  id: string,
  libEntry: readonly string[],
  options: ClientBundleOptions = {},
): BuildFaceConfig {
  const lib = clientLibraryConfig(id, libEntry, options.lib)
  return ({ env }) => {
    const face = buildFace(env?.DSH_BUILD_FACE)
    const client = clientConfig(id, face === undefined
      ? 'src/client/index.ts'
      : 'lib/types/client/index.js', options.splitChunks)
    const node = [lib, ...(options.companions ?? [])]
    if (face === 'host') return options.hostPhase === true ? node : [SKIP_WORKSPACE_BUILD]
    if (face === 'client') return options.hostPhase === true ? [client] : [...node, client]
    return [...node, client]
  }
}

/**
 * Build a Client-only Node library during the Client pass.
 * @param id - Package name used in tsdown diagnostics.
 * @param libEntry - Emitted JavaScript entries consumed from `lib/types`.
 * @returns ENV-selected tsdown config for the Client build face.
 */
export function clientLibrary(id: string, libEntry: readonly string[]): BuildFaceConfig {
  const lib = clientLibraryConfig(id, libEntry)
  return clientOnly([lib])
}

/**
 * Select arbitrary package-local configs only during the Client pass.
 * @param configs - Node-side configs emitted after Client tsc.
 * @returns ENV-selected tsdown config for the Client build face.
 */
export function clientOnly(configs: readonly UserConfig[]): BuildFaceConfig {
  return ({ env }) => buildFace(env?.DSH_BUILD_FACE) === 'host'
    ? [SKIP_WORKSPACE_BUILD]
    : [...configs]
}

interface ClientBundleOptions {
  /** Emit the Node-side artifacts during the Host pass instead of the Client pass. */
  readonly hostPhase?: boolean
  /** Additional Node-side configs emitted alongside the package library. */
  readonly companions?: readonly UserConfig[]
  /** Overrides for the package's primary Node-side library config. */
  readonly lib?: UserConfig
  /** Emit package-local lazy chunks for hosts with asynchronous module loading. */
  readonly splitChunks?: boolean
}

type BuildFace = 'host' | 'client' | undefined

type BuildFaceConfig = (inlineConfig: Pick<UserConfig, 'env'>) => UserConfig[]

function buildFace(value: unknown): BuildFace {
  if (value === undefined || value === 'host' || value === 'client') return value
  throw new Error(`tsdown: --env.DSH_BUILD_FACE must be host or client, received ${String(value)}`)
}

function clientLibraryConfig(
  id: string,
  libEntry: readonly string[],
  overrides: UserConfig = {},
): UserConfig {
  return {
    name: id,
    entry: [...libEntry],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    ...overrides,
  }
}

/** Point generated CJS dynamic imports at the host's revisioned chunk loader. */
function asyncClientChunks(): TsdownPlugin {
  return {
    name: 'dsh-client-async-chunks',
    renderChunk(code, chunk) {
      const fileName = (specifier: string) => specifier.replace(/^\.\//, '')
      const imports = new Set(chunk.dynamicImports.map(fileName).filter(name => /^client\.[\w-]+\.js$/.test(name)))
      if (!imports.size) return null
      const missing = new Set(imports)
      const transformed = new Rolldown.RolldownMagicString(code)
      const call = /Promise\.resolve\(\)\.then\(\(\)\s*=>\s*require\((['"])(\.\/client\.[\w-]+\.js)\1\)\)/g
      for (const match of code.matchAll(call)) {
        const specifier = match[2]!
        if (!imports.has(fileName(specifier))) continue
        missing.delete(fileName(specifier))
        transformed.overwrite(match.index, match.index + match[0].length, 'require.async(' + JSON.stringify(specifier) + ')')
      }
      if (missing.size) throw new Error('client bundle: missing dynamic import expressions for ' + [...missing].join(', '))
      return transformed
    },
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue
        const localImport = output.imports.find(specifier => bundle[specifier.replace(/^\.\//, '')]?.type === 'chunk')
        if (localImport) throw new Error('client bundle: load package-local chunk ' + localImport + ' through import()')
      }
    },
    async writeBundle(options) {
      if (options.dir === undefined) return
      // The host derives the shared entry/chunk revision from the entry file.
      // Publish its new timestamp after all chunk writes have completed.
      const entry = resolvePath(options.dir, 'client.js')
      const info = await stat(entry)
      const completed = new Date(Math.max(Date.now(), Math.ceil(info.mtimeMs) + 1))
      await utimes(entry, completed, completed)
    },
  }
}

function clientConfig(id: string, entry: string, splitChunks = false): UserConfig {
  // Emitted `//#region` markers quote the virtual id verbatim, so the id must
  // not carry the builder's absolute path (repo hygiene forbids it in
  // published artifacts); the Map keeps the real path for load()/watch.
  const cssVirtualPaths = new Map<string, string>()
  const styles = new Map<string, { readonly path: string; readonly text: string }>()
  const styleMarker = `/*__dshPluginStyles_${randomBytes(16).toString('hex')}__*/`
  return {
    name: `${id}/client`,
    entry: { client: entry },
    // Browser bundle lands next to the node half (single lib/ artifact dir;
    // the entryFileNames pin keeps it exactly lib/client.js). clean must stay
    // off — a default clean would wipe the node-half output emitted above.
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    // Types ship from lib/types (tsc); dts here would wrap the banner/footer into .d.cts and break parsing.
    dts: false,
    // Plugin code is fetched outside Vite's module graph, so its own bundle
    // must carry the TS/TSX mapping consumed by browser profiling tools.
    sourcemap: true,
    clean: false,
    external: [...CLIENT_EXTERNALS],
    // Browser bundles inline node-idiom deps (zustand/immer read
    // process.env.NODE_ENV; zustand's esm build also probes
    // import.meta.env.MODE, which a CJS output cannot carry — rolldown flags
    // EMPTY_IMPORT_META). vite defined both on the seed path; tsdown inlining
    // needs the substitutions here or the factory throws ReferenceError at
    // boot / the build gate reds. Both keys honor the build's NODE_ENV so a
    // dev build keeps the dev-branch semantics; artifacts default to production.
    // The bare `import.meta.env` key is required alongside the precise MODE
    // key: zustand probes `import.meta.env ? import.meta.env.MODE : ...`, and
    // the truthiness probe would otherwise survive as an empty import.meta.
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
    },
    // tsdown auto-externalizes package dependencies; anything NOT in the
    // loader module table must inline instead (wire/type layers, zod, clsx —
    // every non-shared dep). A require() the table cannot answer is a
    // guaranteed runtime throw, so the rule is the table list itself: no
    // opinion for table entries (external above wins), bundle everything else.
    noExternal: (id: string) => (CLIENT_EXTERNALS.includes(id) ? undefined : true),
    plugins: [...(splitChunks ? [asyncClientChunks()] : []), {
      // Bundle purity gate (build-time mirror of the module-edge rules):
      // platform seed entries stay external, inline-safe wire layers inline,
      // and every other @deepseek-ai value import is a build error — a
      // cross-plugin value import either inlines a duplicate runtime instance
      // or requires a specifier the frozen module table cannot answer.
      // Cross-plugin collaboration goes through cordis services instead.
      name: 'dsh-client-bundle-purity',
      resolveId(source: string) {
        if (!source.startsWith('@deepseek-ai/')) return null
        if (CLIENT_EXTERNALS.includes(source)) return null // platform module: external wins
        if (VENDORED_LIBRARY.test(source)) return null // vendored library: inline, no shared identity
        if (INLINE_SAFE.test(source) || GENERATED_REMOTE.test(source)) return null // wire contribution: inline is the point
        if (TYPERT_REMOTE_INFO.test(source)) return null // 0.2.1 generated artifact's descriptor assembler: inline-safe
        if (INLINE_PURE_FOLD.test(source)) return null // pure display fold published for browser inlining
        throw new Error(
          `client bundle purity: "${source}" is not a platform module (CLIENT_EXTERNALS), an inline-safe wire layer, or a generated /remote contribution — `
          + 'cross-plugin value imports are forbidden; collaborate through cordis services (type-only imports are erased and never reach this gate)',
        )
      },
    }, {
      name: 'dsh-client-style-factory',
      renderChunk(code, chunk) {
        const marker = styleMarker
        const index = code.indexOf(marker)
        if (index < 0 || code.indexOf(marker, index + marker.length) !== -1) {
          throw new Error(`tsdown: ${id}: missing or repeated style factory marker in ${chunk.fileName}`)
        }
        const resources = new Map<string, string>()
        for (const moduleId of Object.keys(chunk.modules)) {
          const style = styles.get(moduleId)
          if (style !== undefined) resources.set(style.path, style.text)
        }
        const expression = [...resources].map(([path, text]) =>
          `${JSON.stringify(path)}: { text: (context) => ${JSON.stringify(text)} }`).join(',')
        const output = new Rolldown.RolldownMagicString(code)
        output.overwrite(index, index + marker.length,
          resources.size === 0 ? '' : `, meta: () => ({ stylesheets: {${expression}} })`)
        return output
      },
    }, {
      name: 'dsh-css-modules-inline',
      resolveId(source: string, importer: string | undefined) {
        if (!source.endsWith('.module.css')) return null
        const abs = importer !== undefined ? sourceAssetPath(source, importer) : source
        const virtualId = CSS_VIRTUAL_PREFIX + relative(process.cwd(), abs) + CSS_VIRTUAL_SUFFIX
        cssVirtualPaths.set(virtualId, abs)
        return virtualId
      },
      async load(virtualId: string) {
        const fileId = cssVirtualPaths.get(virtualId)
        if (fileId === undefined) return null
        // The virtual id otherwise hides the physical stylesheet from Rolldown's watch graph.
        this.addWatchFile(fileId)
        const source = await readFile(fileId)
        const { code, exports: cssExports } = transform({
          filename: fileId,
          code: source,
          // Container names stay global: `@container dsh-panel (…)` in a
          // plugin's stylesheet must match the container the panel kit's
          // PanelRoot declares in ANOTHER module — hashed per file, the two
          // names never met and every compact rule was dead (2026-10-06).
          cssModules: { pattern: '[hash]_[local]', container: false },
          minify: true,
        })
        const classMap: Record<string, string> = {}
        for (const [local, exp] of Object.entries(cssExports ?? {})) classMap[local] = exp.name
        styles.set(virtualId, { path: relative(process.cwd(), fileId).split(sep).join('/'), text: code.toString() })
        return { code: `export default ${JSON.stringify(classMap)};`, moduleSideEffects: 'no-treeshake' }
      },
    }],
    outputOptions: {
      entryFileNames: 'client.js',
      ...(splitChunks ? { chunkFileNames: 'client.[name].js', dynamicImportInCjs: false } : {}),
      // The map is served from /plugins/<scoped-package>/client.js.map. The
      // browser resolves its local sources back into URLs that mirror the
      // /packages/<group>/<package>/src directories; sourcesContent keeps them usable
      // without exposing that tree as an HTTP route.
      sourcemapPathTransform: browserSourcePath,
      banner: chunk => {
        const registration = chunk.isEntry || !splitChunks ? '' : `chunk: ${JSON.stringify(chunk.fileName)}, `
        return `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, ${registration}factory: (require) => {`
      },
      footer: `return module.exports; }${styleMarker} });`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  }
}

/** Resolve an emitted JS asset import against its source-tree counterpart. */
function sourceAssetPath(source: string, importer: string): string {
  const emitted = resolvePath(dirname(importer), source)
  if (existsSync(emitted)) return emitted
  const marker = `${sep}lib${sep}types${sep}`
  const boundary = emitted.indexOf(marker)
  if (boundary < 0) return emitted
  return resolvePath(emitted.slice(0, boundary), 'src', emitted.slice(boundary + marker.length))
}
