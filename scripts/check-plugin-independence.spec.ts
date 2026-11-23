import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  checkInjectName,
  findBareSkillProviders,
  findCardTools,
  findToolNames,
  findCrossImports,
  findInjects,
  isAllowedEdge,
  isCompanionRow,
  packageNameOf,
  parsePatchInjects,
  parsePatchNames,
  parsePresetGrantRows,
  parseTopLevelPatchRowBlocks,
  parseTopLevelPatchRows,
  scanPackage,
  scanTree,
  stripCodeComments,
} from './check-plugin-independence.ts'

describe('evaluation search apparatus', () => {
  it('pins the same pre-rc.5 providers in every evaluation composition', () => {
    const expected = '- id: web\n  config:\n    searchProvider: deepseek-search-api\n    fetchProvider: http\n'
    for (const file of [
      'packages/eval-suite/cordis.patch.yml',
      'packages/local-agent-dsh-headless/cordis.patch.yml',
      'profiles/eval/cordis.patch.yml',
    ]) {
      expect(readFileSync(join(import.meta.dirname, '..', file), 'utf8'), file).toContain(expected)
    }
  })
})

describe('parsePatchNames', () => {
  it('reads quoted names and flags unquoted ones (@ is YAML-reserved)', () => {
    const patch = `- insert:\n    - id: a\n      name: '@khorsheed/dsh-a'\n    - id: b\n      name: "@khorsheed/dsh-b"\n    - id: c\n      name: '@khorsheed/dsh-c'\n`
    expect(parsePatchNames(patch)).toEqual([
      { name: '@khorsheed/dsh-a', quoted: true },
      { name: '@khorsheed/dsh-b', quoted: true },
      { name: '@khorsheed/dsh-c', quoted: true },
    ])
    const bad = `- insert:\n    - id: a\n      name: ${'@khorsheed/dsh-a'}\n`
    expect(parsePatchNames(bad)).toEqual([{ name: '@khorsheed/dsh-a', quoted: false }])
  })
})

describe('parsePatchInjects', () => {
  it('reads bare service names from inline inject rows', () => {
    const patch = `    - id: runner\n      name: '@khorsheed/dsh-x'\n      inject: [localAgentDshHeadlessStartup]\n`
    expect(parsePatchInjects(patch)).toEqual(['localAgentDshHeadlessStartup'])
    expect(parsePatchInjects('- id: a\n  name: \'@khorsheed/dsh-a\'\n')).toEqual([])
  })
})

describe('parseTopLevelPatchRows', () => {
  it('reads insert rows and bare overrides, skipping nested composition content', () => {
    // The preset-bundle shape: three top-level rows, each with a scoped
    // composition under config.plugins whose ids/names must NOT surface —
    // they compose in the preset's scope, never at the profile root.
    const patch = [
      '- id: tool-subagent-claude-code',
      '  disabled: true',
      '',
      '- insert:',
      '    - id: preset-dev',
      "      name: '@deepseek-ai/dsh-agent-preset'",
      '      config:',
      '        id: dev',
      '        plugins:',
      '          - id: persona',
      "            name: '@deepseek-ai/dsh-persona'",
      '          - id: planning',
      "            name: 'cordis:group'",
      '            group: true',
      '            config:',
      '              - id: plan-mode',
      "                name: '@deepseek-ai/dsh-plan-mode'",
      '',
      '    # a comment between rows',
      '    - id: preset-dsh-eval',
      "      name: '@deepseek-ai/dsh-agent-preset'",
      '      config:',
      '        id: dsh-eval',
      '        plugins:',
      '          - id: persona',
      "            name: '@deepseek-ai/dsh-persona'",
      '',
      '    - id: tool-x',
      "      name: '@khorsheed/dsh-x'",
      '      config:',
      '        provider: kimi-cli',
      '        args:',
      '          - !!js process.execPath',
    ].join('\n')
    expect(parseTopLevelPatchRows(patch)).toEqual([
      { id: 'tool-subagent-claude-code', name: undefined },
      { id: 'preset-dev', name: '@deepseek-ai/dsh-agent-preset' },
      { id: 'preset-dsh-eval', name: '@deepseek-ai/dsh-agent-preset' },
      { id: 'tool-x', name: '@khorsheed/dsh-x' },
    ])
  })

  it('reads rows whose name sits on the item line and ignores entries with neither id nor name', () => {
    const patch = `- insert:\n    - name: '@khorsheed/dsh-a'\n      id: a\n- remove: ghost\n`
    expect(parseTopLevelPatchRows(patch)).toEqual([{ id: 'a', name: '@khorsheed/dsh-a' }])
  })
})

describe('parseTopLevelPatchRowBlocks', () => {
  it('carries the row content block with comments, blank lines and quote style normalized away', () => {
    const patch = [
      '- insert:',
      '    # a comment above the row',
      "    - id: core\n      name: '@khorsheed/dsh-core'\n      config:\n        # an inner comment\n        homesRoot: /tmp",
      '',
      "    - id: next\n      name: \"@khorsheed/dsh-next\"  ",
    ].join('\n')
    const blocks = parseTopLevelPatchRowBlocks(patch)
    expect(blocks).toEqual([
      { id: 'core', name: '@khorsheed/dsh-core', block: '    - id: core\n      name: "@khorsheed/dsh-core"\n      config:\n        homesRoot: /tmp' },
      { id: 'next', name: '@khorsheed/dsh-next', block: '    - id: next\n      name: "@khorsheed/dsh-next"' },
    ])
  })
})

describe('parsePresetGrantRows', () => {
  const patch = [
    '- insert:',
    '    - id: core',
    "      name: '@khorsheed/dsh-core'",
    '',
    '    - id: preset-dsh-demo',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: dsh-demo',
    '        plugins:',
    '          - id: persona',
    "            name: '@deepseek-ai/dsh-persona'",
    '          - id: planning',
    "            name: 'cordis:group'",
    '            group: true',
    '            config:',
    '              - id: member-surface',
    "                name: '@khorsheed/dsh-member/agent'",
    '          - id: tool-x',
    "            name: '@khorsheed/dsh-x/tool'",
    '',
    '    - id: tail',
    "      name: '@khorsheed/dsh-tail'",
  ].join('\n')

  it('reads every (id, name) item under the named preset row, at any depth', () => {
    expect(parsePresetGrantRows(patch, 'preset-dsh-demo')).toEqual([
      { id: 'persona', name: '@deepseek-ai/dsh-persona' },
      { id: 'planning', name: 'cordis:group' },
      { id: 'member-surface', name: '@khorsheed/dsh-member/agent' },
      { id: 'tool-x', name: '@khorsheed/dsh-x/tool' },
    ])
  })

  it('returns nothing when the row id is absent or carries no plugins list', () => {
    expect(parsePresetGrantRows(patch, 'preset-ghost')).toEqual([])
    expect(parsePresetGrantRows('- insert:\n    - id: preset-dsh-demo\n      name: \'@deepseek-ai/dsh-agent-preset\'\n', 'preset-dsh-demo')).toEqual([])
    expect(parsePresetGrantRows('- insert:\n    - id: preset-dsh-demo\n      name: \'@deepseek-ai/dsh-agent-preset\'\n      config:\n        plugins: []\n', 'preset-dsh-demo')).toEqual([])
  })
})

describe('companion composition rows', () => {
  it('isCompanionRow matches a package name carrying a subpath', () => {
    expect(isCompanionRow({ id: 'game-agent', name: '@khorsheed/dsh-game/agent' })).toBe(true)
    expect(isCompanionRow({ id: 'game', name: '@khorsheed/dsh-game' })).toBe(false)
    expect(isCompanionRow({ id: 'tool-subagent-codex' })).toBe(false)
    expect(isCompanionRow({ id: 'preset-dsh-eval', name: '@deepseek-ai/dsh-agent-preset' })).toBe(false)
  })

  it('packageNameOf drops the subpath', () => {
    expect(packageNameOf('@khorsheed/dsh-game/agent')).toBe('@khorsheed/dsh-game')
    expect(packageNameOf('@khorsheed/dsh-game')).toBe('@khorsheed/dsh-game')
  })
})

describe('preset-declarations bundles', () => {
  function fixture(pkg: Record<string, unknown>, files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-preset-'))
    const dir = join(root, 'presets')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    return {
      pkg: { dir: 'presets', path: dir, json: pkg as never },
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  }

  const PATCH = [
    '- insert:',
    '    - id: preset-dev',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: dev',
    '        plugins:',
    '          - id: persona',
    "            name: '@deepseek-ai/dsh-persona'",
  ].join('\n')

  it('passes a well-formed preset-declarations bundle (no own runtime row)', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-presets',
        files: ['lib', 'cordis.patch.yml', 'locale/*.json'],
        exports: { './locale/*.json': './locale/*.json' },
        keywords: ['dsh', 'dsh-plugin'],
        repository: { url: 'git+https://github.com/Khorsheed/dsh-plugins.git', directory: 'packages/presets' },
        dsh: { bundle: { patch: './cordis.patch.yml', kind: 'preset-declarations' } },
      },
      {
        'cordis.patch.yml': PATCH,
        'locale/en.json': '{"meta":{"title":"Agent Presets","description":"Scene presets."}}',
        'locale/zh.json': '{"meta":{"title":"预设模式","description":"场景预设。"}}',
      },
    )
    try {
      expect(scanPackage(pkg, ['@khorsheed/dsh-presets'])).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('flags a preset-declarations row named anything but the official preset plugin, or with a non-preset id', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-presets',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml', kind: 'preset-declarations' } },
      },
      {
        'cordis.patch.yml': `- insert:\n    - id: preset-dev\n      name: '@deepseek-ai/dsh-agent-preset'\n    - id: presets\n      name: '@khorsheed/dsh-presets'\n    - id: eval\n      name: '@deepseek-ai/dsh-agent-preset'\n`,
      },
    )
    try {
      const findings = scanPackage(pkg, ['@khorsheed/dsh-presets']).filter((f) => f.kind === 'identity')
      expect(findings.some((f) => f.detail.includes('presets is named @khorsheed/dsh-presets'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('row id eval does not match preset-<id>'))).toBe(true)
      expect(findings).toHaveLength(2)
    } finally {
      cleanup()
    }
  })

  it('flags a self-mounting package without the kind whose rows are all preset declarations', () => {
    // The regression the kind exists for: without the declaration the identity
    // rule reports the missing own row instead of silently accepting a bundle
    // that mounts no runtime row of its own.
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-presets',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      { 'cordis.patch.yml': PATCH },
    )
    try {
      const findings = scanPackage(pkg, ['@khorsheed/dsh-presets'])
      expect(findings.some((f) => f.kind === 'identity' && f.detail.includes('no row named @khorsheed/dsh-presets'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags an unknown bundle kind', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-presets',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml', kind: 'whatever' } },
      },
      { 'cordis.patch.yml': PATCH },
    )
    try {
      const findings = scanPackage(pkg, ['@khorsheed/dsh-presets'])
      expect(findings.some((f) => f.kind === 'bundle kind' && f.detail.includes('is not one of'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('lets nested preset rows reuse profile-root ids of other packages (scoped composition, no collision)', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-tree-'))
    const write = (dir: string, json: Record<string, unknown>, patch: string) => {
      const path = join(root, dir)
      mkdirSync(path, { recursive: true })
      writeFileSync(join(path, 'package.json'), JSON.stringify(json))
      writeFileSync(join(path, 'cordis.patch.yml'), patch)
    }
    write('kimi', {
      name: '@khorsheed/dsh-local-agent-kimi',
      private: true,
      files: ['lib', 'cordis.patch.yml'],
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }, `- insert:\n    - id: local-agent-kimi\n      name: '@khorsheed/dsh-local-agent-kimi'\n`)
    write('presets', {
      name: '@khorsheed/dsh-presets',
      private: true,
      files: ['lib', 'cordis.patch.yml'],
      dsh: { bundle: { patch: './cordis.patch.yml', kind: 'preset-declarations' } },
    }, [
      '- insert:',
      '    - id: preset-dev',
      "      name: '@deepseek-ai/dsh-agent-preset'",
      '      config:',
      '        id: dev',
      '        plugins:',
      // Since the family fold the delegation tool rows are nested preset rows
      // naming the provider's own ./tool entry — two presets may share the row
      // id, and a nested row may reuse another package's profile-root id.
      '          - id: tool-subagent-kimi',
      "            name: '@khorsheed/dsh-local-agent-kimi/tool'",
      '          - id: local-agent-kimi',
      "            name: '@khorsheed/dsh-local-agent-kimi'",
      '    - id: preset-dsh-eval',
      "      name: '@deepseek-ai/dsh-agent-preset'",
      '      config:',
      '        id: dsh-eval',
      '        plugins:',
      '          - id: tool-subagent-kimi',
      "            name: '@khorsheed/dsh-local-agent-kimi/tool'",
    ].join('\n'))
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'loader row id')
      expect(findings).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('family bundles', () => {
  function fixture(pkg: Record<string, unknown>, files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-family-'))
    const dir = join(root, 'bundle')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    return {
      pkg: { dir: 'bundle', path: dir, json: pkg as never },
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  }

  function packagesRoot(specs: Array<{ dir: string; json: Record<string, unknown>; files: Record<string, string> }>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-family-tree-'))
    for (const s of specs) {
      const dir = join(root, s.dir)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify(s.json))
      for (const [rel, text] of Object.entries(s.files)) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true })
        writeFileSync(join(dir, rel), text)
      }
    }
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
  }

  const localeFiles = (title: string, zhTitle: string): Record<string, string> => ({
    'locale/en.json': `{"meta":{"title":"${title}","description":"Demo card."}}`,
    'locale/zh.json': `{"meta":{"title":"${zhTitle}","description":"演示卡片。"}}`,
  })
  const CARD_MANIFEST = {
    files: ['lib', 'cordis.patch.yml', 'locale/*.json'],
    exports: { './locale/*.json': './locale/*.json' },
  }
  const core = {
    dir: 'core',
    json: {
      name: '@khorsheed/dsh-core',
      private: true,
      ...CARD_MANIFEST,
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    },
    files: {
      ...localeFiles('Core', '核心'),
      'cordis.patch.yml': [
        '- id: tool-core-official',
        '  disabled: true',
        '',
        '- insert:',
        '    - id: core',
        "      name: '@khorsheed/dsh-core'",
        '      config:',
        '        homesRoot: /tmp',
      ].join('\n'),
    },
  }
  const provider = {
    dir: 'provider',
    json: {
      name: '@khorsheed/dsh-provider',
      private: true,
      ...CARD_MANIFEST,
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    },
    files: {
      ...localeFiles('Provider', '委派方'),
      // The provider's canonical rows include one naming a package that does
      // NOT self-mount (the pre-fold local-agent shape: a provider patch's
      // tool row named the family's deps-only tool package) — the bundle's
      // allowlist is the union of member canonical rows, so this row must
      // pass verbatim.
      'cordis.patch.yml': `- insert:\n    - id: provider\n      name: '@khorsheed/dsh-provider'\n\n    - id: tool-subagent-demo\n      name: '@khorsheed/dsh-provider-tool'\n      config:\n        provider: demo\n`,
    },
  }
  const BUNDLE_PATCH = [
    '- id: tool-core-official',
    '  disabled: true',
    '',
    '- insert:',
    '    - id: core',
    "      name: '@khorsheed/dsh-core'",
    '      config:',
    '        homesRoot: /tmp',
    '',
    '    - id: provider',
    "      name: '@khorsheed/dsh-provider'",
    '',
    '    - id: tool-subagent-demo',
    "      name: '@khorsheed/dsh-provider-tool'",
    '      config:',
    '        provider: demo',
  ].join('\n')
  const bundleJson = {
    name: '@khorsheed/dsh-bundle-demo',
    private: true,
    ...CARD_MANIFEST,
    dependencies: { '@khorsheed/dsh-core': 'workspace:*', '@khorsheed/dsh-provider': 'workspace:*' },
    dsh: {
      bundle: {
        patch: './cordis.patch.yml',
        kind: 'family',
        members: ['@khorsheed/dsh-core', '@khorsheed/dsh-provider'],
      },
      references: ['@khorsheed/dsh-core', '@khorsheed/dsh-provider'],
    },
  }
  const bundle = {
    dir: 'bundle',
    json: bundleJson,
    files: { ...localeFiles('Demo Suite', '演示套件'), 'cordis.patch.yml': BUNDLE_PATCH, 'src/index.ts': 'export const MEMBERS = 2\n' },
  }
  const MEMBER_NAMES = ['@khorsheed/dsh-core', '@khorsheed/dsh-provider', '@khorsheed/dsh-bundle-demo']

  it('passes a well-formed family bundle: member edges, roster, verbatim rows, no own surface', () => {
    const { root, cleanup } = packagesRoot([core, provider, bundle])
    try {
      expect(scanTree(root).findings).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('flags a member missing from dependencies or dsh.references, a ghost member, and self-membership', () => {
    const { pkg, cleanup } = fixture(
      {
        ...bundleJson,
        dependencies: { '@khorsheed/dsh-core': 'workspace:*' },
        dsh: {
          bundle: {
            patch: './cordis.patch.yml',
            kind: 'family',
            members: ['@khorsheed/dsh-core', '@khorsheed/dsh-provider', '@khorsheed/dsh-ghost', '@khorsheed/dsh-bundle-demo'],
          },
          references: ['@khorsheed/dsh-core'],
        },
      },
      { 'cordis.patch.yml': BUNDLE_PATCH },
    )
    try {
      const findings = scanPackage(pkg, MEMBER_NAMES).filter((f) => f.kind === 'family bundle')
      expect(findings.some((f) => f.detail.includes('@khorsheed/dsh-provider is not in dependencies'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('@khorsheed/dsh-provider is not registered in dsh.references'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('@khorsheed/dsh-ghost, which is not a package in this repo'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('names the bundle itself'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('requires a non-empty members list and no browser half', () => {
    const { pkg, cleanup } = fixture(
      {
        ...bundleJson,
        dsh: { bundle: { patch: './cordis.patch.yml', kind: 'family' }, client: { platform: 'web' } },
      },
      { 'cordis.patch.yml': BUNDLE_PATCH },
    )
    try {
      const findings = scanPackage(pkg, MEMBER_NAMES).filter((f) => f.kind === 'family bundle')
      expect(findings.some((f) => f.detail.includes('non-empty dsh.bundle.members'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('no dsh.client browser half'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags runtime registrations in the bundle sources (pure composition)', () => {
    const { pkg, cleanup } = fixture(bundleJson, {
      'cordis.patch.yml': BUNDLE_PATCH,
      'src/index.ts': `import type { Context } from '@deepseek-ai/cordis'\nexport function apply(ctx: Context): void {\n  ctx.tools.register({ name: 'x' } as never)\n}\n`,
    })
    try {
      const findings = scanPackage(pkg, MEMBER_NAMES).filter((f) => f.kind === 'family bundle')
      expect(findings.some((f) => f.detail.includes('export function apply'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags a member that does not self-mount, an invented row, and a member contributing no row', () => {
    const lib = {
      dir: 'lib-only',
      json: {
        name: '@khorsheed/dsh-lib-only',
        private: true,
        dsh: { composition: { component: 'source-plane-library' } },
      },
      files: {},
    }
    const invented = {
      ...bundle,
      json: {
        ...bundleJson,
        dependencies: { ...bundleJson.dependencies, '@khorsheed/dsh-lib-only': 'workspace:*' },
        dsh: {
          bundle: {
            patch: './cordis.patch.yml',
            kind: 'family',
            members: ['@khorsheed/dsh-core', '@khorsheed/dsh-provider', '@khorsheed/dsh-lib-only'],
          },
          references: ['@khorsheed/dsh-core', '@khorsheed/dsh-provider', '@khorsheed/dsh-lib-only'],
        },
      },
      files: {
        'cordis.patch.yml': `${BUNDLE_PATCH}\n    - id: core-2\n      name: '@khorsheed/dsh-core'\n`,
        'src/index.ts': 'export const MEMBERS = 3\n',
      },
    }
    const { root, cleanup } = packagesRoot([core, provider, lib, invented])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'family bundle')
      expect(findings.some((f) => f.detail.includes('@khorsheed/dsh-lib-only does not self-mount'))).toBe(true)
      expect(findings.some((f) => f.detail.includes("row core-2 (@khorsheed/dsh-core) is not a top-level row of that member's own patch"))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags a bare override row no member patch carries', () => {
    const overridden = {
      ...bundle,
      files: {
        'cordis.patch.yml': `- id: ghost-row\n  disabled: true\n\n${BUNDLE_PATCH}\n`,
        'src/index.ts': 'export const MEMBERS = 2\n',
      },
    }
    const { root, cleanup } = packagesRoot([core, provider, overridden])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'family bundle')
      expect(findings.some((f) => f.detail.includes('override row ghost-row matches no top-level row of any member'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags a declared member whose rows the patch omits', () => {
    const partial = {
      ...bundle,
      files: {
        'cordis.patch.yml': `- insert:\n    - id: core\n      name: '@khorsheed/dsh-core'\n      config:\n        homesRoot: /tmp\n`,
        'src/index.ts': 'export const MEMBERS = 2\n',
      },
    }
    const { root, cleanup } = packagesRoot([core, provider, partial])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'family bundle')
      expect(findings.some((f) => f.detail.includes('@khorsheed/dsh-provider contributes no row'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('does not count member rows twice in the row-id ledger or the ownership scan', () => {
    // The sanction's reason to exist: the bundle re-mounts the members'
    // canonical rows, and installing the bundle alone applies only ITS patch
    // (reconcilePlugins folds direct dependencies), so no row mounts twice.
    const { root, cleanup } = packagesRoot([core, provider, bundle])
    try {
      const findings = scanTree(root).findings
      expect(findings.filter((f) => f.kind === 'loader row id')).toEqual([])
      expect(findings.filter((f) => f.kind === 'patch row ownership')).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('still flags a family bundle row naming a NON-member self-mounting package', () => {
    const stranger = {
      dir: 'stranger',
      json: {
        name: '@khorsheed/dsh-stranger',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      files: { 'cordis.patch.yml': `- insert:\n    - id: stranger\n      name: '@khorsheed/dsh-stranger'\n` },
    }
    const poaching = {
      ...bundle,
      files: {
        'cordis.patch.yml': `${BUNDLE_PATCH}\n    - id: stranger\n      name: '@khorsheed/dsh-stranger'\n`,
        'src/index.ts': 'export const MEMBERS = 2\n',
      },
    }
    const { root, cleanup } = packagesRoot([core, provider, stranger, poaching])
    try {
      const findings = scanTree(root).findings
      expect(findings.some((f) => f.kind === 'patch row ownership' && f.detail.includes('@khorsheed/dsh-stranger'))).toBe(true)
      expect(findings.some((f) => f.kind === 'family bundle' && f.detail.includes('stranger is named @khorsheed/dsh-stranger'))).toBe(true)
    } finally {
      cleanup()
    }
  })
})

describe('mode bundles', () => {
  // A mode bundle = a family bundle plus exactly one preset row for its
  // declared dsh.bundle.mode. Fixtures reuse the family vocabulary: one
  // self-mounting member whose canonical row the bundle re-mounts verbatim.
  function packagesRoot(specs: Array<{ dir: string; json: Record<string, unknown>; files: Record<string, string> }>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-mode-tree-'))
    for (const s of specs) {
      const dir = join(root, s.dir)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify(s.json))
      for (const [rel, text] of Object.entries(s.files)) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true })
        writeFileSync(join(dir, rel), text)
      }
    }
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
  }

  const CARD_MANIFEST = {
    files: ['lib', 'cordis.patch.yml', 'locale/*.json'],
    exports: { './locale/*.json': './locale/*.json' },
  }
  const member = {
    dir: 'member',
    json: {
      name: '@khorsheed/dsh-member',
      private: true,
      ...CARD_MANIFEST,
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    },
    files: {
      'locale/en.json': `{"meta":{"title":"Member","description":"Demo card."}}`,
      'locale/zh.json': `{"meta":{"title":"成员","description":"演示卡片。"}}`,
      'cordis.patch.yml': `- insert:\n    - id: member\n      name: '@khorsheed/dsh-member'\n`,
    },
  }
  const PRESET_ROW = [
    '    - id: preset-dsh-demo',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: dsh-demo',
    "        name: '演示模式'",
    '        plugins: []',
  ].join('\n')
  const MODE_PATCH = `- insert:\n    - id: member\n      name: '@khorsheed/dsh-member'\n\n${PRESET_ROW}\n`
  const modeJson = {
    name: '@khorsheed/dsh-demo',
    private: true,
    ...CARD_MANIFEST,
    dependencies: { '@khorsheed/dsh-member': 'workspace:*' },
    dsh: {
      bundle: { patch: './cordis.patch.yml', kind: 'mode', members: ['@khorsheed/dsh-member'], mode: 'dsh-demo' },
      references: ['@khorsheed/dsh-member'],
    },
  }
  const modeBundle = {
    dir: 'mode-demo',
    json: modeJson,
    files: {
      'locale/en.json': `{"meta":{"title":"Demo Mode","description":"Demo mode pack."}}`,
      'locale/zh.json': `{"meta":{"title":"演示模式包","description":"演示模式包。"}}`,
      'cordis.patch.yml': MODE_PATCH,
      'src/index.ts': 'export const MODE = 1\n',
    },
  }

  it('passes a well-formed mode bundle: verbatim member row plus its one preset row', () => {
    const { root, cleanup } = packagesRoot([member, modeBundle])
    try {
      expect(scanTree(root).findings).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('requires dsh.bundle.mode matching the preset id, and forbids it on other kinds', () => {
    const noMode = { ...modeBundle, json: { ...modeJson, dsh: { ...modeJson.dsh, bundle: { patch: './cordis.patch.yml', kind: 'mode', members: ['@khorsheed/dsh-member'] } } } }
    const { root: rootA, cleanup: cleanA } = packagesRoot([member, noMode])
    try {
      expect(scanTree(rootA).findings.some((f) => f.detail.includes('requires dsh.bundle.mode'))).toBe(true)
    } finally {
      cleanA()
    }
    const familyWithMode = { ...modeBundle, json: { ...modeJson, dsh: { ...modeJson.dsh, bundle: { patch: './cordis.patch.yml', kind: 'family', members: ['@khorsheed/dsh-member'], mode: 'dsh-demo' } } } }
    const { root: rootB, cleanup: cleanB } = packagesRoot([member, familyWithMode])
    try {
      const findings = scanTree(rootB).findings
      expect(findings.some((f) => f.detail.includes('only mode bundles carry a preset row'))).toBe(true)
    } finally {
      cleanB()
    }
  })

  it('flags a missing/duplicated preset row and a row id that does not match the mode', () => {
    const noPreset = { ...modeBundle, files: { ...modeBundle.files, 'cordis.patch.yml': `- insert:\n    - id: member\n      name: '@khorsheed/dsh-member'\n` } }
    const { root: rootA, cleanup: cleanA } = packagesRoot([member, noPreset])
    try {
      expect(scanTree(rootA).findings.some((f) => f.detail.includes('exactly one') && f.detail.includes('preset-dsh-demo'))).toBe(true)
    } finally {
      cleanA()
    }
    const wrongId = { ...modeBundle, files: { ...modeBundle.files, 'cordis.patch.yml': MODE_PATCH.replace('preset-dsh-demo', 'preset-dsh-other') } }
    const { root: rootB, cleanup: cleanB } = packagesRoot([member, wrongId])
    try {
      expect(scanTree(rootB).findings.some((f) => f.detail.includes('exactly one'))).toBe(true)
    } finally {
      cleanB()
    }
  })

  it('flags a stray extra row and a second mode bundle claiming the same mode', () => {
    const stray = {
      ...modeBundle,
      files: { ...modeBundle.files, 'cordis.patch.yml': `${MODE_PATCH}\n    - id: stranger\n      name: '@khorsheed/dsh-stranger'\n` },
    }
    const { root: rootA, cleanup: cleanA } = packagesRoot([member, stray])
    try {
      expect(scanTree(rootA).findings.some((f) => f.kind === 'mode bundle' && f.detail.includes('named @khorsheed/dsh-stranger'))).toBe(true)
    } finally {
      cleanA()
    }
    const rival = {
      dir: 'mode-rival',
      json: { ...modeJson, name: '@khorsheed/dsh-rival' },
      files: modeBundle.files,
    }
    const { root: rootB, cleanup: cleanB } = packagesRoot([member, modeBundle, rival])
    try {
      expect(scanTree(rootB).findings.some((f) => f.kind === 'bundle kind' && f.detail.includes('"dsh-demo" is claimed by'))).toBe(true)
    } finally {
      cleanB()
    }
  })

  // Companion composition rows (a member row named with a subpath beyond the
  // package, like `@khorsheed/dsh-member/agent`) never mount at a pack's
  // profile root: they live in the mode preset's grant list, and the pack
  // must keep the grant — same id, same name.
  const memberWithAgent = {
    dir: 'member-agent',
    json: {
      name: '@khorsheed/dsh-member-agent',
      private: true,
      ...CARD_MANIFEST,
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    },
    files: {
      'locale/en.json': `{"meta":{"title":"Member Agent","description":"Demo card."}}`,
      'locale/zh.json': `{"meta":{"title":"成员甲","description":"演示卡片。"}}`,
      'cordis.patch.yml': [
        '- insert:',
        "    - id: member-agent",
        "      name: '@khorsheed/dsh-member-agent'",
        "    - id: member-agent-surface",
        "      name: '@khorsheed/dsh-member-agent/agent'",
      ].join('\n'),
    },
  }
  const GRANTED_PRESET_ROW = [
    '    - id: preset-dsh-demo',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: dsh-demo',
    "        name: '演示模式'",
    '        plugins:',
    '          - id: persona',
    "            name: '@deepseek-ai/dsh-persona'",
    '          - id: member-agent-surface',
    "            name: '@khorsheed/dsh-member-agent/agent'",
  ].join('\n')
  const grantJson = {
    ...modeJson,
    dependencies: { '@khorsheed/dsh-member': 'workspace:*', '@khorsheed/dsh-member-agent': 'workspace:*' },
    dsh: {
      bundle: { patch: './cordis.patch.yml', kind: 'mode', members: ['@khorsheed/dsh-member', '@khorsheed/dsh-member-agent'], mode: 'dsh-demo' },
      references: ['@khorsheed/dsh-member', '@khorsheed/dsh-member-agent'],
    },
  }
  const grantBundle = (patch: string) => ({
    dir: 'mode-demo',
    json: grantJson,
    files: {
      'locale/en.json': `{"meta":{"title":"Demo Mode","description":"Demo mode pack."}}`,
      'locale/zh.json': `{"meta":{"title":"演示模式包","description":"演示模式包。"}}`,
      'cordis.patch.yml': patch,
      'src/index.ts': 'export const MODE = 1\n',
    },
  })
  const GRANT_PATCH = `- insert:\n    - id: member\n      name: '@khorsheed/dsh-member'\n\n    - id: member-agent\n      name: '@khorsheed/dsh-member-agent'\n\n${GRANTED_PRESET_ROW}\n`

  it('passes when a member companion row lives only in the preset grant list', () => {
    const { root, cleanup } = packagesRoot([member, memberWithAgent, grantBundle(GRANT_PATCH)])
    try {
      expect(scanTree(root).findings).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('flags a companion composition row mounted at the pack profile root', () => {
    const rooted = [
      '- insert:',
      "    - id: member\n      name: '@khorsheed/dsh-member'",
      '',
      "    - id: member-agent\n      name: '@khorsheed/dsh-member-agent'",
      '',
      "    - id: member-agent-surface\n      name: '@khorsheed/dsh-member-agent/agent'",
      '',
      GRANTED_PRESET_ROW,
      '',
    ].join('\n')
    const { root, cleanup } = packagesRoot([member, memberWithAgent, grantBundle(rooted)])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'mode bundle')
      expect(findings.some((f) => f.detail.includes('member-agent-surface') && f.detail.includes('companion composition row'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags a subtracted companion row the preset never grants', () => {
    const noGrant = [
      '- insert:',
      "    - id: member\n      name: '@khorsheed/dsh-member'",
      '',
      "    - id: member-agent\n      name: '@khorsheed/dsh-member-agent'",
      '',
      PRESET_ROW,
      '',
    ].join('\n')
    const { root, cleanup } = packagesRoot([member, memberWithAgent, grantBundle(noGrant)])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'mode bundle')
      expect(findings.some((f) => f.detail.includes('member-agent-surface') && f.detail.includes('never granted by the preset row preset-dsh-demo'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags a preset composition naming a @khorsheed module outside the members', () => {
    const strangerGrant = GRANT_PATCH.replace(
      "          - id: member-agent-surface\n            name: '@khorsheed/dsh-member-agent/agent'",
      "          - id: member-agent-surface\n            name: '@khorsheed/dsh-member-agent/agent'\n          - id: stranger-tool\n            name: '@khorsheed/dsh-stranger/tool'",
    )
    const { root, cleanup } = packagesRoot([member, memberWithAgent, grantBundle(strangerGrant)])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'mode bundle')
      expect(findings.some((f) => f.detail.includes('@khorsheed/dsh-stranger/tool') && f.detail.includes('not one of the declared dsh.bundle.members'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('finds a grant nested inside a cordis:group (depth is not restricted)', () => {
    const nestedGrant = GRANT_PATCH.replace(
      "          - id: member-agent-surface\n            name: '@khorsheed/dsh-member-agent/agent'",
      [
        "          - id: planning",
        "            name: 'cordis:group'",
        '            group: true',
        '            config:',
        '              - id: member-agent-surface',
        "                name: '@khorsheed/dsh-member-agent/agent'",
      ].join('\n'),
    )
    const { root, cleanup } = packagesRoot([member, memberWithAgent, grantBundle(nestedGrant)])
    try {
      expect(scanTree(root).findings).toEqual([])
    } finally {
      cleanup()
    }
  })
})

describe('findInjects', () => {
  it('parses export const inject arrays', () => {
    expect(findInjects(`export const inject = ['localAgent', 'subagents', "subprocess"]`))
      .toEqual(['localAgent', 'subagents', 'subprocess'])
    expect(findInjects('const x = 1')).toEqual([])
  })
})

describe('findCrossImports', () => {
  it('collects khorsheed specifiers from import/require forms', () => {
    const src = [
      `import type { X } from '@khorsheed/dsh-local-agent'`,
      `const a = require('@khorsheed/dsh-file-preview')`,
      `const b = require.resolve('@khorsheed/dsh-local-agent-dsh-headless')`,
      `await import('@khorsheed/dsh-local-agent-kimi')`,
      `import('@khorsheed/dsh-local-agent')`, // duplicate dedupes
    ].join('\n')
    expect(findCrossImports(src).sort()).toEqual([
      '@khorsheed/dsh-file-preview',
      '@khorsheed/dsh-local-agent',
      '@khorsheed/dsh-local-agent-dsh-headless',
      '@khorsheed/dsh-local-agent-kimi',
    ])
  })

  it('ignores prose mentions that are not imports', () => {
    expect(findCrossImports('// ships in the bundle @khorsheed/dsh-local-agent patch')).toEqual([])
  })
})

describe('findBareSkillProviders', () => {
  it('flags bare provider literals on runtime skill registrations', () => {
    const src = [
      `skills.register({`,
      `  name,`,
      `  source: 'runtime',`,
      `  provider: 'ankh-guard',`,
      `})`,
    ].join('\n')
    expect(findBareSkillProviders(src)).toEqual(['ankh-guard'])
  })

  it('accepts the full package name and PACKAGE_NAME references', () => {
    expect(findBareSkillProviders(`skills.register({ source: 'runtime', provider: '@khorsheed/dsh-game' })`)).toEqual([])
    expect(findBareSkillProviders(`skills.register({ source: 'runtime', provider: PACKAGE_NAME })`)).toEqual([])
  })

  it('ignores provider literals outside runtime-skill files', () => {
    // local-agent provider ids (provider: 'kimi-cli' & friends) are not skill
    // attributions — the gate is the `source: 'runtime'` marker.
    expect(findBareSkillProviders(`const meta = { provider: 'kimi-cli' }`)).toEqual([])
  })
})

describe('checkInjectName', () => {
  it('rejects injecting a community package outright', () => {
    expect(checkInjectName('kimi', '@khorsheed/dsh-local-agent')).toMatch('probe with ctx.get')
  })

  it('limits community services to their owning family', () => {
    expect(checkInjectName('local-agent-kimi', 'localAgent')).toBeNull()
    expect(checkInjectName('whalesong', 'localAgent')).toMatch('owning family')
    expect(checkInjectName('local-agent-dsh-headless', 'localAgentDshHeadlessStartup')).toBeNull()
    expect(checkInjectName('local-agent-dsh', 'localAgentDshHeadlessStartup')).toMatch('owning family')
  })

  it('passes official host services', () => {
    expect(checkInjectName('taskpilot', 'commands')).toBeNull()
    expect(checkInjectName('whalesong', 'webServer')).toBeNull()
  })
})

describe('isAllowedEdge', () => {
  it('allows the sanctioned pairs and nothing else', () => {
    expect(isAllowedEdge('local-agent-kimi', '@khorsheed/dsh-local-agent')).toBe(true)
    expect(isAllowedEdge('file-preview', '@khorsheed/dsh-client-ui-content-preview')).toBe(true)
    expect(isAllowedEdge('library', '@khorsheed/dsh-client-ui-handwriting')).toBe(true)
    expect(isAllowedEdge('canvas', '@khorsheed/dsh-client-ui-handwriting')).toBe(true)
    expect(isAllowedEdge('client-ui-handwriting', '@khorsheed/dsh-library')).toBe(false)
    expect(isAllowedEdge('whalesong', '@khorsheed/dsh-file-preview')).toBe(false)
    expect(isAllowedEdge('file-preview', '@khorsheed/dsh-client-ui-file-preview')).toBe(false)
  })
})

describe('scanPackage', () => {
  function fixture(pkg: Record<string, unknown>, files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-'))
    const dir = join(root, 'demo')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    return {
      pkg: { dir: 'demo', path: dir, json: pkg as never },
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  }

  it('passes a well-formed standalone plugin', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        files: ['lib', 'cordis.patch.yml', 'locale/*.json'],
        exports: { './locale/*.json': './locale/*.json' },
        keywords: ['dsh', 'dsh-plugin'],
        repository: { url: 'git+https://github.com/Khorsheed/dsh-plugins.git', directory: 'packages/demo' },
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      {
        'cordis.patch.yml': `- insert:\n    - id: demo\n      name: '@khorsheed/dsh-demo'\n`,
        'src/invariant.ts': `const PACKAGE_NAME = '@khorsheed/dsh-demo'\n`,
        'locale/en.json': '{"meta":{"title":"Demo","description":"Demo card."}}',
        'locale/zh.json': '{"meta":{"title":"演示","description":"演示卡片。"}}',
      },
    )
    try {
      expect(scanPackage(pkg, ['@khorsheed/dsh-demo'])).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('flags an unquoted patch name, a missing files entry, and stale metadata', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        files: ['lib'],
        repository: { url: 'git+https://github.com/deepseek-ai/deepseek-harness.git', directory: 'packages/x/demo' },
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      {
        'cordis.patch.yml': `- insert:\n    - id: demo\n      name: ${'@khorsheed/dsh-demo'}\n`,
        'src/invariant.ts': `const PACKAGE_NAME = 'dsh-demo'\n`,
      },
    )
    try {
      const kinds = scanPackage(pkg, ['@khorsheed/dsh-demo']).map((f) => f.kind)
      expect(kinds).toContain('self-mounting') // patch not in files
      expect(kinds).toContain('identity') // unquoted name + PACKAGE_NAME mismatch
      expect(kinds).toContain('publish metadata')
    } finally {
      cleanup()
    }
  })

  it('flags cross-plugin imports outside the sanctioned pairs', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      {
        'cordis.patch.yml': `- insert:\n    - id: demo\n      name: '@khorsheed/dsh-demo'\n`,
        'src/index.ts': `import { x } from '@khorsheed/dsh-local-agent'\n`,
      },
    )
    try {
      const findings = scanPackage(pkg, ['@khorsheed/dsh-demo', '@khorsheed/dsh-local-agent'])
      expect(findings.map((f) => f.kind)).toContain('cross-plugin import')
    } finally {
      cleanup()
    }
  })

  it('flags a payload directory that files does not cover', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        files: ['lib', 'cordis.patch.yml'],
        keywords: ['dsh', 'dsh-plugin'],
        repository: { url: 'git+https://github.com/Khorsheed/dsh-plugins.git', directory: 'packages/demo' },
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      {
        'cordis.patch.yml': `- insert:\n    - id: demo\n      name: '@khorsheed/dsh-demo'\n`,
        'src/invariant.ts': `const PACKAGE_NAME = '@khorsheed/dsh-demo'\n`,
        'skills/demo/SKILL.md': '# demo\n',
      },
    )
    try {
      const findings = scanPackage(pkg, ['@khorsheed/dsh-demo'])
      expect(findings.map((f) => f.detail).join()).toContain('skills/ exists but is not covered by files')
    } finally {
      cleanup()
    }
  })

  it('flags a foreign-scope self reference in docs', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      {
        'cordis.patch.yml': `- insert:\n    - id: demo\n      name: '@khorsheed/dsh-demo'\n`,
        'README.md': `# ${'@deepseek-ai/dsh-demo'}\n`,
      },
    )
    try {
      const findings = scanPackage(pkg, ['@khorsheed/dsh-demo'])
      expect(findings.map((f) => f.kind)).toContain('foreign scope')
    } finally {
      cleanup()
    }
  })

  it('requires composition metadata when a package does not self-mount', () => {
    const { pkg, cleanup } = fixture(
      { name: '@khorsheed/dsh-demo', private: true, files: ['lib'] },
      { 'src/index.ts': 'export const x = 1\n' },
    )
    try {
      expect(scanPackage(pkg, ['@khorsheed/dsh-demo']).map((f) => f.kind)).toContain('self-mounting')
    } finally {
      cleanup()
    }
  })

  it('rejects a package that declares a composition component and self-mounts', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' }, composition: { component: 'preset-composed-row' } },
      },
      { 'cordis.patch.yml': `- insert:\n    - id: demo\n      name: '@khorsheed/dsh-demo'\n` },
    )
    try {
      expect(scanPackage(pkg, ['@khorsheed/dsh-demo']).map((f) => f.kind)).toContain('composition component')
    } finally {
      cleanup()
    }
  })
})

describe('composition metadata and the NO_OWN_PATCH cross-check', () => {
  function packagesRoot(specs: Array<{ dir: string; json: Record<string, unknown> }>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-comp-'))
    for (const s of specs) {
      const dir = join(root, s.dir)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify(s.json))
    }
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
  }

  it('flags metadata that NO_OWN_PATCH does not mirror', () => {
    const { root, cleanup } = packagesRoot([
      { dir: 'demo', json: { name: '@khorsheed/dsh-demo', private: true, dsh: { composition: { component: 'preset-composed-row' } } } },
    ])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'composition component')
      expect(findings.some((f) => f.detail.includes('not listed in NO_OWN_PATCH'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags a NO_OWN_PATCH entry that declares no metadata', () => {
    const { root, cleanup } = packagesRoot([
      { dir: 'local-agent-dsh-headless', json: { name: '@khorsheed/dsh-local-agent-dsh-headless', private: true } },
    ])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'composition component')
      expect(findings.some((f) => f.detail.includes('declares no dsh.composition.component'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('rejects a component value outside the declared vocabulary', () => {
    const { root, cleanup } = packagesRoot([
      { dir: 'local-agent-dsh-headless', json: { name: '@khorsheed/dsh-local-agent-dsh-headless', private: true, dsh: { composition: { component: 'whatever' } } } },
    ])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'composition component')
      expect(findings.some((f) => f.detail.includes('is not one of'))).toBe(true)
    } finally {
      cleanup()
    }
  })
})

describe('display metadata', () => {
  function fixture(pkg: Record<string, unknown>, files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-card-'))
    const dir = join(root, 'demo')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    return {
      pkg: { dir: 'demo', path: dir, json: pkg as never },
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  }

  const MANIFEST = {
    name: '@khorsheed/dsh-demo',
    files: ['lib', 'cordis.patch.yml', 'locale/*.json'],
    exports: { './locale/*.json': './locale/*.json' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }
  const FILES = {
    'cordis.patch.yml': `- insert:\n    - id: demo\n      name: '@khorsheed/dsh-demo'\n`,
    'locale/en.json': '{"meta":{"title":"Demo","description":"Demo card."}}',
    'locale/zh.json': '{"meta":{"title":"演示","description":"演示卡片。"}}',
  }

  it('flags a self-mounting package with no locale directory (the raw-package-name card)', () => {
    const { pkg, cleanup } = fixture(MANIFEST, { 'cordis.patch.yml': FILES['cordis.patch.yml'] })
    try {
      const findings = scanPackage(pkg, [MANIFEST.name]).filter((f) => f.kind === 'display metadata')
      expect(findings.some((f) => f.path.endsWith('locale/en.json'))).toBe(true)
      expect(findings.some((f) => f.path.endsWith('locale/zh.json'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags a locale file whose meta.title or meta.description is missing or empty', () => {
    const { pkg, cleanup } = fixture(MANIFEST, {
      ...FILES,
      'locale/zh.json': '{"meta":{"title":"演示"}}',
    })
    try {
      const findings = scanPackage(pkg, [MANIFEST.name]).filter((f) => f.kind === 'display metadata')
      expect(findings.some((f) => f.detail.includes('meta.description'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('meta.title'))).toBe(false)
    } finally {
      cleanup()
    }
  })

  it('flags the manifest when the locale files would not resolve or ship', () => {
    const { pkg, cleanup } = fixture(
      { ...MANIFEST, files: ['lib', 'cordis.patch.yml'], exports: {} },
      FILES,
    )
    try {
      const findings = scanPackage(pkg, [MANIFEST.name]).filter((f) => f.kind === 'display metadata')
      expect(findings.some((f) => f.detail.includes('./locale/*.json'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('locale/*.json — the published tarball'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('flags two self-mounting packages sharing a card title (tree-level)', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-card-tree-'))
    for (const dir of ['a', 'b']) {
      mkdirSync(join(root, dir, 'locale'), { recursive: true })
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ ...MANIFEST, name: `@khorsheed/dsh-${dir}` }))
      writeFileSync(join(root, dir, 'cordis.patch.yml'), `- insert:\n    - id: ${dir}\n      name: '@khorsheed/dsh-${dir}'\n`)
      writeFileSync(join(root, dir, 'locale', 'en.json'), FILES['locale/en.json'])
      writeFileSync(join(root, dir, 'locale', 'zh.json'), FILES['locale/zh.json'])
    }
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'display metadata')
      expect(findings.some((f) => f.detail.includes('"演示"'))).toBe(true)
      expect(findings.some((f) => f.detail.includes('"Demo"'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('repo tree', () => {
  it('every package in packages/ conforms', () => {
    const { count, findings } = scanTree(join(import.meta.dirname!, '..', 'packages'))
    expect(count).toBeGreaterThan(0)
    expect(findings).toEqual([])
  })
})

describe('family data references', () => {
  function fixture(pkg: Record<string, unknown>, files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-ref-'))
    const dir = join(root, 'demo')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    return {
      pkg: { dir: 'demo', path: dir, json: pkg as never },
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  }

  const PATCH = `- insert:\n    - id: demo\n      name: '@khorsheed/dsh-demo'\n`
  const CLIENT = `export const TOOL_ROW_MODULE = '@khorsheed/dsh-demo-tool'\n`
  const NAMES = ['@khorsheed/dsh-demo', '@khorsheed/dsh-demo-tool']

  it('flags a sibling the code names as data with neither an edge nor dsh.references', () => {
    // The regression this rule exists for: delete a core's `dsh.references`
    // while its client bundle still carries the companion row name — the pack
    // gate would catch it, `pnpm check:plugins` must too.
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      { 'cordis.patch.yml': PATCH, 'src/client/Badge.tsx': CLIENT },
    )
    try {
      const findings = scanPackage(pkg, NAMES)
      expect(findings.map((f) => f.kind)).toContain('data reference')
      expect(findings.some((f) => f.detail.includes('@khorsheed/dsh-demo-tool'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('passes when the same data mention is declared in dsh.references', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' }, references: ['@khorsheed/dsh-demo-tool'] },
      },
      { 'cordis.patch.yml': PATCH, 'src/client/Badge.tsx': CLIENT },
    )
    try {
      expect(scanPackage(pkg, NAMES).filter((f) => f.kind === 'data reference')).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('passes when the code mentions the sibling as prose only (comments are not references)', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      { 'cordis.patch.yml': PATCH, 'src/index.ts': `// moved to @khorsheed/dsh-demo-tool\n/* see @khorsheed/dsh-demo-tool */\nexport const x = 1\n` },
    )
    try {
      expect(scanPackage(pkg, NAMES).filter((f) => f.kind === 'data reference')).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('flags a reference that is not a repo package or that duplicates an edge', () => {
    const { pkg, cleanup } = fixture(
      {
        name: '@khorsheed/dsh-demo',
        private: true,
        files: ['lib', 'cordis.patch.yml'],
        dependencies: { '@khorsheed/dsh-demo-tool': 'workspace:*' },
        dsh: { bundle: { patch: './cordis.patch.yml' }, references: ['@khorsheed/dsh-ghost', '@khorsheed/dsh-demo-tool'] },
      },
      { 'cordis.patch.yml': PATCH },
    )
    try {
      const refs = scanPackage(pkg, NAMES).filter((f) => f.kind === 'data reference')
      expect(refs.some((f) => f.detail.includes('not a package in this repo'))).toBe(true)
      expect(refs.some((f) => f.detail.includes('also a dependency edge'))).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('stripCodeComments leaves string literals alone', () => {
    expect(stripCodeComments(`const u = 'https://x/@khorsheed/dsh-demo-tool'\n// @khorsheed/dsh-gone\n`))
      .toContain("@khorsheed/dsh-demo-tool")
    expect(stripCodeComments(`const u = 'https://x'\n// @khorsheed/dsh-gone\n`))
      .not.toContain('@khorsheed/dsh-gone')
  })
})

describe('patch row ownership', () => {
  function packagesRoot(specs: Array<{ dir: string; json: Record<string, unknown>; files: Record<string, string> }>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-tree-'))
    for (const s of specs) {
      const dir = join(root, s.dir)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify(s.json))
      for (const [rel, text] of Object.entries(s.files)) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true })
        writeFileSync(join(dir, rel), text)
      }
    }
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
  }

  const core = {
    dir: 'core',
    json: { name: '@khorsheed/dsh-core', private: true, files: ['lib', 'cordis.patch.yml'], dsh: { bundle: { patch: './cordis.patch.yml' } } },
    files: { 'cordis.patch.yml': `- insert:\n    - id: core\n      name: '@khorsheed/dsh-core'\n` },
  }

  it('flags a patch that inserts another self-mounting package row', () => {
    // The local-agent incident, generically frozen: a provider patch must never
    // re-insert the core row (both installed → the core row mounts twice).
    const { root, cleanup } = packagesRoot([core, {
      dir: 'provider',
      json: { name: '@khorsheed/dsh-provider', private: true, files: ['lib', 'cordis.patch.yml'], dsh: { bundle: { patch: './cordis.patch.yml' } } },
      files: { 'cordis.patch.yml': `- insert:\n    - id: provider\n      name: '@khorsheed/dsh-provider'\n    - id: core\n      name: '@khorsheed/dsh-core'\n` },
    }])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'patch row ownership')
      expect(findings).toHaveLength(1)
      expect(findings[0]!.path).toContain('provider')
      expect(findings[0]!.detail).toContain('@khorsheed/dsh-core')
    } finally {
      cleanup()
    }
  })

  it('allows a patch to insert a companion row that does not self-mount', () => {
    const { root, cleanup } = packagesRoot([core, {
      dir: 'companion',
      json: { name: '@khorsheed/dsh-companion', private: true, files: ['lib', 'cordis.patch.yml'], dsh: { bundle: { patch: './cordis.patch.yml' } } },
      files: { 'cordis.patch.yml': `- insert:\n    - id: companion\n      name: '@khorsheed/dsh-companion'\n    - id: companion-tool\n      name: '@khorsheed/dsh-companion-tool'\n` },
    }])
    try {
      expect(scanTree(root).findings.filter((f) => f.kind === 'patch row ownership')).toEqual([])
    } finally {
      cleanup()
    }
  })
})

describe('cross-bundle row parity', () => {
  // A row id shared by several bundle patches must carry the same YAML item
  // content in every one (dev / bundle-eval / bundle-local-agent re-mounting
  // the local-agent rows; dev / bundle-local-agent sharing the room row). Compared as YAML content: comments, blank lines and scalar
  // quoting are normalized; anything else must match.
  function packagesRoot(specs: Array<{ dir: string; json: Record<string, unknown>; files: Record<string, string> }>) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-independence-parity-'))
    for (const s of specs) {
      const dir = join(root, s.dir)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify(s.json))
      for (const [rel, text] of Object.entries(s.files)) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true })
        writeFileSync(join(dir, rel), text)
      }
    }
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
  }

  const CARD_MANIFEST = {
    files: ['lib', 'cordis.patch.yml', 'locale/*.json'],
    exports: { './locale/*.json': './locale/*.json' },
  }
  const core = {
    dir: 'core',
    json: { name: '@khorsheed/dsh-core', private: true, ...CARD_MANIFEST, dsh: { bundle: { patch: './cordis.patch.yml' } } },
    files: {
      'locale/en.json': `{"meta":{"title":"Core","description":"Demo card."}}`,
      'locale/zh.json': `{"meta":{"title":"核心","description":"演示卡片。"}}`,
      'cordis.patch.yml': `- insert:\n    - id: core\n      name: '@khorsheed/dsh-core'\n      config:\n        homesRoot: /tmp\n`,
    },
  }
  const familyJson = (name: string) => ({
    name,
    private: true,
    ...CARD_MANIFEST,
    dependencies: { '@khorsheed/dsh-core': 'workspace:*' },
    dsh: {
      bundle: { patch: './cordis.patch.yml', kind: 'family', members: ['@khorsheed/dsh-core'] },
      references: ['@khorsheed/dsh-core'],
    },
  })
  const familyBundle = (dir: string, name: string, patch: string) => ({
    dir,
    json: familyJson(name),
    files: {
      'locale/en.json': `{"meta":{"title":"${name} Suite","description":"Demo card."}}`,
      'locale/zh.json': `{"meta":{"title":"${name} 套件","description":"演示卡片。"}}`,
      'cordis.patch.yml': patch,
      'src/index.ts': 'export const MEMBERS = 1\n',
    },
  })

  it('passes when the shared row is verbatim modulo comments and quote style', () => {
    const patchA = `- insert:\n    # core row comment\n    - id: core\n      name: '@khorsheed/dsh-core'\n      config:\n        homesRoot: /tmp\n`
    const patchB = `- insert:\n    - id: core\n      name: "@khorsheed/dsh-core"\n      config:\n        # another comment\n        homesRoot: /tmp\n`
    const { root, cleanup } = packagesRoot([
      core,
      familyBundle('bundle-a', '@khorsheed/dsh-bundle-a', patchA),
      familyBundle('bundle-b', '@khorsheed/dsh-bundle-b', patchB),
    ])
    try {
      expect(scanTree(root).findings).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('flags a shared row id whose content drifts between bundle patches', () => {
    const patchA = `- insert:\n    - id: core\n      name: '@khorsheed/dsh-core'\n      config:\n        homesRoot: /tmp\n`
    const patchB = `- insert:\n    - id: core\n      name: '@khorsheed/dsh-core'\n      config:\n        homesRoot: /var\n`
    const { root, cleanup } = packagesRoot([
      core,
      familyBundle('bundle-a', '@khorsheed/dsh-bundle-a', patchA),
      familyBundle('bundle-b', '@khorsheed/dsh-bundle-b', patchB),
    ])
    try {
      const findings = scanTree(root).findings.filter((f) => f.kind === 'bundle row parity')
      expect(findings).toHaveLength(1)
      expect(findings[0]!.detail).toContain('"core"')
      expect(findings[0]!.detail).toContain('@khorsheed/dsh-bundle-a')
      expect(findings[0]!.detail).toContain('@khorsheed/dsh-bundle-b')
    } finally {
      cleanup()
    }
  })

  it('exempts preset rows (their parity is composition-level, owned by the parity specs)', () => {
    const preset = (description: string) => [
      '- insert:',
      '    - id: core',
      "      name: '@khorsheed/dsh-core'",
      '      config:',
      '        homesRoot: /tmp',
      '',
      '    - id: preset-dsh-demo',
      "      name: '@deepseek-ai/dsh-agent-preset'",
      '      config:',
      '        id: dsh-demo',
      `        description: ${description}`,
      '        plugins: []',
      '',
    ].join('\n')
    const { root, cleanup } = packagesRoot([
      core,
      familyBundle('bundle-a', '@khorsheed/dsh-bundle-a', preset('one copy')),
      familyBundle('bundle-b', '@khorsheed/dsh-bundle-b', preset('a drifted copy')),
    ])
    try {
      expect(scanTree(root).findings.filter((f) => f.kind === 'bundle row parity')).toEqual([])
    } finally {
      cleanup()
    }
  })
})

describe('conversation cards (docs/agent-nav.md)', () => {
  it('reads the tools a package defines and the tools it seats cards for', () => {
    expect(findToolNames(`const a = defineTool({\n  name: 'game_open',\n})\n// defineTool({ name: 'commented_out' })\nconst b = defineTool({ name: 'game_publish' })`))
      .toEqual(['game_open', 'game_publish'])
    expect(findCardTools(`registerDestinationCards(fx, slots, conv, {\n  owner: 'x',\n  tools: ['game_open', 'game_publish'],\n  face,\n})`))
      .toEqual(['game_open', 'game_publish'])
  })

  it('flags a card for a tool the package does not define, and destination lines without cards', () => {
    const root = mkdtempSync(join(tmpdir(), 'cards-'))
    try {
      const pkgDir = join(root, 'packages', 'demo')
      mkdirSync(join(pkgDir, 'src', 'client'), { recursive: true })
      writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: '@khorsheed/dsh-demo', dsh: { composition: { component: 'source-plane-library' } } }))
      writeFileSync(join(pkgDir, 'src', 'tools.ts'), "export const t = defineTool({ name: 'demo_write' })\n")
      writeFileSync(join(pkgDir, 'src', 'nav-line.ts'), "export const NAV_MARK = '⟦dsh-nav⟧'\n")
      const scan = () => scanPackage({ dir: 'demo', path: pkgDir, json: JSON.parse('{"name":"@khorsheed/dsh-demo","dsh":{"composition":{"component":"source-plane-library"}}}') } as never, [])
        .filter(finding => finding.kind === 'conversation cards')
      expect(scan().map(f => f.detail)).toEqual(['writes destination lines but seats no conversation cards (registerDestinationCards)'])
      writeFileSync(join(pkgDir, 'src', 'client', 'index.ts'), "registerDestinationCards(fx, slots, conv, { owner: 'd', tools: ['demo_write', 'demo_gone'], face })\n")
      expect(scan().map(f => f.detail)).toEqual(['seats a card for "demo_gone", which this package defines no tool for'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
