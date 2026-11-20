import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AssetState } from './types.ts'

const STATE_ROOT_SEGMENT = 'dsh-asset-manager'

export function emptyAssetState(): AssetState {
  return { version: 1, portfolios: [], accounts: [], snapshots: [], drafts: [], profiles: {}, plans: [], operationEvents: [], quotes: {}, quoteErrors: {}, fxRates: {}, fxErrors: {}, quoteSettings: { autoUpdate: false } }
}

function normalizeState(value: unknown): AssetState {
  if (typeof value !== 'object' || value === null) throw new Error('asset state is not an object')
  const state = value as Partial<AssetState>
  if (state.version !== 1) throw new Error(`unsupported asset state version ${String(state.version)}`)
  return {
    version: 1,
    portfolios: Array.isArray(state.portfolios) ? state.portfolios : [],
    accounts: Array.isArray(state.accounts) ? state.accounts : [],
    snapshots: Array.isArray(state.snapshots) ? state.snapshots : [],
    drafts: Array.isArray(state.drafts) ? state.drafts : [],
    profiles: typeof state.profiles === 'object' && state.profiles !== null ? state.profiles : {},
    plans: Array.isArray(state.plans) ? state.plans : [],
    operationEvents: Array.isArray(state.operationEvents) ? state.operationEvents : [],
    quotes: state.quotes ?? {},
    quoteErrors: state.quoteErrors ?? {},
    fxRates: state.fxRates ?? {},
    fxErrors: state.fxErrors ?? {},
    quoteSettings: {
      autoUpdate: state.quoteSettings?.autoUpdate === true,
      ...(state.quoteSettings?.updatedAt === undefined ? {} : { updatedAt: state.quoteSettings.updatedAt }),
      ...(state.quoteSettings?.lastManualRefreshAt === undefined ? {} : { lastManualRefreshAt: state.quoteSettings.lastManualRefreshAt }),
      ...(state.quoteSettings?.lastScheduledRefreshAt === undefined ? {} : { lastScheduledRefreshAt: state.quoteSettings.lastScheduledRefreshAt }),
    },
  }
}

export function resolveAssetStateRoot(configured?: string): string {
  if (configured !== undefined && configured !== '') return configured
  const home = process.env.DSH_HOME
  if (home !== undefined && home !== '') return join(home, 'state', STATE_ROOT_SEGMENT)
  return join(process.cwd(), `.${STATE_ROOT_SEGMENT}`)
}

export function mintAssetId(prefix: string): string {
  return `${prefix}_${randomUUID()}`
}

export class AssetStore {
  readonly root: string
  state: AssetState
  private unavailableReason?: string
  private queue: Promise<void> = Promise.resolve()

  constructor(config: { stateRoot?: string } = {}) {
    this.root = resolveAssetStateRoot(config.stateRoot)
    this.state = emptyAssetState()
    try {
      mkdirSync(this.root, { recursive: true })
      const file = join(this.root, 'state.json')
      if (existsSync(file)) this.state = normalizeState(JSON.parse(readFileSync(file, 'utf8')))
    } catch (error) {
      this.unavailableReason = error instanceof Error ? error.message : String(error)
    }
  }

  get available(): boolean { return this.unavailableReason === undefined }
  get reason(): string | undefined { return this.unavailableReason }

  async commit<T>(mutate: (state: AssetState) => T): Promise<T> {
    const result = mutate(this.state)
    this.queue = this.queue.then(async () => {
      if (this.unavailableReason !== undefined) return
      try {
        mkdirSync(this.root, { recursive: true })
        const temporary = join(this.root, `state.${process.pid}.tmp`)
        writeFileSync(temporary, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8')
        renameSync(temporary, join(this.root, 'state.json'))
      } catch (error) {
        this.unavailableReason = error instanceof Error ? error.message : String(error)
      }
    })
    await this.queue
    return result
  }
}
