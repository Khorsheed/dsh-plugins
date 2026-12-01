#!/usr/bin/env tsx
/**
 * Convert the community's pre-0.2.3 custom Session events to official plugin
 * records, without changing the source store. Only v4 log-only event types
 * already owned by this repository are converted. Core rows, sequence numbers,
 * timestamps, payloads, and frame boundaries are preserved.
 *
 * Usage: pnpm exec tsx scripts/migrate-plugin-session-records.ts <source-root> <output-root>
 * DSH_HARNESS selects the already-built host used for physical I/O and acceptance.
 * @module scripts/migrate-plugin-session-records
 */
import type { Context } from '@deepseek-ai/cordis'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOM_EVENT_TYPES } from '../packages/room/src/records.ts'

type Compression = 'none' | 'zstd'
type Row = Record<string, unknown>
interface Snapshot {
  header: { id: string; version: number; cwd?: string }
  location?: { kind: string; path: string }
}
interface Reader {
  list(): Promise<readonly Snapshot[]>
  open(id: string, access: 'read'): Promise<{
    read(offset?: number): Promise<{ events: Row[] }>
    close(): Promise<void>
  }>
}
interface Zstd {
  scanZstdFrames(bytes: Buffer): { frames: { start: number; end: number }[]; tornStart?: number }
  decompressZstdFrame(bytes: Buffer): Promise<Buffer>
  compressZstdFrame(bytes: Buffer | string): Promise<Buffer>
}
export interface MigrationOptions {
  readonly source: string
  readonly output: string
  readonly harness?: string
}
export interface MigrationReport {
  readonly sessions: number
  readonly convertedSessions: number
  readonly convertedRecords: number
}

const EXTENSION_TYPES = new Set<string>([
  ...ROOM_EVENT_TYPES,
  'local-agent/context', 'local-agent/stream', 'local-agent/compaction', 'local-agent/execution',
])
const require = createRequire(import.meta.url)

function harnessPath(options: MigrationOptions): string {
  return options.harness ?? process.env.DSH_HARNESS ?? join(process.env.HOME ?? '', 'code/deepseek-harness')
}

async function plugin(harness: string): Promise<{ apply(ctx: Context, config: { root: string; compression: Compression }): Promise<void> }> {
  // Native ESM loading preserves the host's transitive rrule default import.
  return import(pathToFileURL(join(harness, 'packages/session/session-persistence-jsonl/lib/index.js')).href) as Promise<{ apply(ctx: Context, config: { root: string; compression: Compression }): Promise<void> }>
}

async function zstd(harness: string): Promise<Zstd> {
  return import(pathToFileURL(join(harness, 'packages/session/session-persistence-jsonl/lib/types/zstd.js')).href) as Promise<Zstd>
}

async function mount(root: string, compression: Compression, harness: string): Promise<{ ctx: Context; dispose(): Promise<void> }> {
  const { Context: ContextClass } = require(join(harness, 'vendor/cordis/lib/index.js')) as { Context: new () => Context }
  const ctx = new ContextClass()
  const fiber = ctx.plugin(await plugin(harness), { root, compression })
  await fiber.await()
  return { ctx, dispose: () => fiber.dispose() }
}

function reader(ctx: Context): Reader {
  return ctx.get('sessionPersistence') as unknown as Reader
}

function convertText(text: string, hasHeader: boolean): { text: string; rows: Row[]; converted: number } {
  const lines = text.split('\n')
  if (hasHeader) {
    const header = JSON.parse(lines[0]!) as { version?: unknown }
    if (header.version !== 4) throw new Error('only current v4 session artifacts are supported')
  }
  let converted = 0
  const rows: Row[] = []
  const output = lines.map((line, index) => {
    if (line === '') return line
    const event = JSON.parse(line) as Row
    if (!hasHeader || index > 0) rows.push(event)
    if (hasHeader && index === 0 || typeof event['type'] !== 'string' || !EXTENSION_TYPES.has(event['type'])) return line
    if (event['surfaceOp'] !== undefined || event['sourceEventSeqs'] !== undefined) {
      throw new Error(`extension event ${event['type']} carries model-surface metadata; refusing an opaque conversion`)
    }
    converted += 1
    return JSON.stringify({ ...event, type: `plugin:${event['type']}`, ignorable: true })
  })
  return { text: output.join('\n'), rows, converted }
}

async function convertArtifact(path: string, output: string, harness: string): Promise<{ rows: Row[]; converted: number }> {
  mkdirSync(dirname(output), { recursive: true })
  const bytes = readFileSync(path)
  const temporary = `${output}.tmp`
  if (path.endsWith('.zstd')) {
    const codec = await zstd(harness)
    const scan = codec.scanZstdFrames(bytes)
    if (scan.tornStart !== undefined) throw new Error(`${path}: torn final frame; repair it before migration`)
    const frames: Buffer[] = []
    const rows: Row[] = []
    let converted = 0
    for (const [index, range] of scan.frames.entries()) {
      const source = bytes.subarray(range.start, range.end)
      const text = (await codec.decompressZstdFrame(source)).toString('utf8')
      const result = convertText(text, index === 0)
      if (index === 0 && result.text !== text) throw new Error(`${path}: the header frame must remain unchanged`)
      converted += result.converted
      rows.push(...result.rows)
      frames.push(await codec.compressZstdFrame(result.text))
    }
    writeFileSync(temporary, Buffer.concat(frames), { flag: 'wx' })
    renameSync(temporary, output)
    return { rows, converted }
  }
  const result = convertText(bytes.toString('utf8'), true)
  writeFileSync(temporary, result.text, { flag: 'wx' })
  renameSync(temporary, output)
  return result
}

function sameEventSources(source: unknown, loaded: unknown): boolean {
  if (JSON.stringify(source) === JSON.stringify(loaded)) return true
  if (!Array.isArray(source) || !Array.isArray(loaded)) return false
  let at = 0
  for (const item of source) {
    if (typeof item === 'number') {
      if (loaded[at++] !== item) return false
      continue
    }
    if (!Array.isArray(item) || item.length !== 2 || !Number.isSafeInteger(item[0]) || !Number.isSafeInteger(item[1]) || item[1] < item[0]) return false
    for (let seq = item[0]; seq <= item[1]; seq++) if (loaded[at++] !== seq) return false
  }
  return at === loaded.length
}

function compareRows(source: readonly Row[], loaded: readonly Row[], path: string): void {
  if (source.length !== loaded.length) throw new Error(`${path}: event count changed during migration`)
  for (const [index, before] of source.entries()) {
    const after = loaded[index]!
    const type = typeof before['type'] === 'string' && EXTENSION_TYPES.has(before['type']) ? `plugin:${before['type']}` : before['type']
    if (after['type'] !== type || JSON.stringify(after['data']) !== JSON.stringify(before['data'])
      || after['seq'] !== before['seq'] || after['time'] !== before['time']
      || JSON.stringify(after['surfaceOp']) !== JSON.stringify(before['surfaceOp'])
      || !sameEventSources(before['sourceEventSeqs'], after['sourceEventSeqs'])) {
      throw new Error(`${path}: event ${String(before['seq'])} changed beyond the plugin-record envelope`)
    }
    if (EXTENSION_TYPES.has(before['type'] as string) && after['ignorable'] !== true) {
      throw new Error(`${path}: converted event ${String(before['seq'])} is not ignorable`)
    }
  }
}

/** Migrate and independently reopen every output artifact through the real host reader. */
export async function migratePluginSessionLogs(options: MigrationOptions): Promise<MigrationReport> {
  const source = resolve(options.source)
  const output = resolve(options.output)
  if (source === output) {
    throw new Error('source and output must be distinct directories')
  }
  if (!statSync(source).isDirectory()) throw new Error(`source is not a directory: ${source}`)
  if (existsSync(output)) throw new Error(`output already exists; choose a new directory: ${output}`)
  const harness = harnessPath(options)
  const compressed = readdirSync(source, { recursive: true }).some(path => path.endsWith('.jsonl.zstd'))
  const uncompressed = readdirSync(source, { recursive: true }).some(path => path.endsWith('.jsonl'))
  if (compressed && uncompressed) throw new Error('mixed compressed and uncompressed stores need separate migrations')
  const compression: Compression = compressed ? 'zstd' : 'none'
  const input = await mount(source, compression, harness)
  let snapshots: readonly Snapshot[]
  try { snapshots = await reader(input.ctx).list() } finally { await input.dispose() }
  mkdirSync(output, { recursive: true })
  const files: { snapshot: Snapshot; path: string; rows: Row[]; converted: number }[] = []
  for (const snapshot of snapshots) {
    if (snapshot.location?.kind !== 'jsonl') throw new Error(`${snapshot.header.id}: no physical JSONL artifact`)
    const path = snapshot.location.path
    const rel = relative(source, path)
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${path}: artifact escapes the source root`)
    const destination = join(output, rel)
    const result = await convertArtifact(path, destination, harness)
    files.push({ snapshot, path: destination, ...result })
  }
  if (files.some(file => file.path.endsWith('.zstd') !== compressed)) {
    throw new Error('the store changed compression during migration; rerun against a stable offline copy')
  }
  const accepted = await mount(output, compression, harness)
  try {
    for (const file of files) {
      const handle = await reader(accepted.ctx).open(file.snapshot.header.id, 'read')
      try { compareRows(file.rows, (await handle.read(0)).events, file.path) } finally { await handle.close() }
    }
  } finally { await accepted.dispose() }
  return {
    sessions: files.length,
    convertedSessions: files.filter(file => file.converted > 0).length,
    convertedRecords: files.reduce((total, file) => total + file.converted, 0),
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [source, output] = process.argv.slice(2)
  if (source === undefined || output === undefined) {
    process.stderr.write('usage: migrate-plugin-session-records.ts <source-root> <output-root>\n')
    process.exit(2)
  }
  try {
    const report = await migratePluginSessionLogs({ source, output })
    process.stdout.write(`migrated ${report.convertedRecords} record(s) in ${report.convertedSessions} session(s); verified ${report.sessions} log(s) under ${resolve(output)}\n`)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
