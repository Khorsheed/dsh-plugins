import { IconAssets } from './icons.tsx'
import { destination, offerWorkbench, projectRows } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@khorsheed/dsh-asset-manager/remote'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { UiSessionStatus } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import assetManagerRemote from '@khorsheed/dsh-asset-manager/remote'
import { followerHostOf, registerDestinationCards, releaseInteraction, startNavFollower } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { en, NS, zh } from './locales.ts'
import { ASSET_KIND, ASSET_TAB_ID, assetDefinition } from './definition.tsx'
import { AssetPanel } from './AssetPanel.tsx'
import { createAssetStore } from './store.ts'
import { AssetTabVisibility, RegistrationToggle, type AssetPluginInventorySnapshot } from './preset-visibility.ts'
import type { AssetNavParams } from '../nav-line.ts'

export const inject = ['slots', 'remote', 'locale', 'sidebarRightTabs', 'sessions']
export { AssetPanel } from './AssetPanel.tsx'
export { ASSET_KIND, ASSET_TAB_ID } from './definition.tsx'

type SessionListCurrent = SessionListState & { current?: SessionId; byId: Record<SessionId, { id: SessionId; retainedBy?: Readonly<Record<string, number>> }> }
function mainSessionId(list: SessionListState): SessionId | undefined {
  const view = list as SessionListCurrent
  return Object.values(view.byId).find(session => (session.retainedBy?.mainView ?? 0) > 0)?.id ?? view.current
}
interface ConversationInput {
  readonly state: { getSnapshot(): { draft: string } }
  setDraft(value: string): void
  addAttachments?(ids: readonly unknown[]): boolean
  submit?(mode?: 'queue'): void
}
interface ConversationDrafts {
  createDrafts?(sessionId: SessionId, files: readonly File[]): readonly { id: unknown }[]
  releaseDraftAttachments?(drafts: readonly { id: unknown }[]): void
}
type SessionActivity = Pick<UiSessionStatus, 'getSnapshot' | 'subscribe'>

export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try { disposers.push(await ctx.remote.$mount(assetManagerRemote)) } catch (error) { ctx.logger.error(error) }
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'asset-manager: locale')
  const t = ctx.locale.bind(NS)
  const remote = ctx.get('remote:assetManager')
  if (remote === undefined) return async () => { for (const dispose of disposers.reverse()) await dispose() }
  const inputFor = (sessionId: SessionId): ConversationInput | undefined => {
    try {
      const scope = ctx.get('sessions')?.scope(sessionId)
      const input = (scope?.get('conversation') as { input?: { for(actx: unknown): unknown } } | undefined)?.input?.for(scope)
      const face = input as Partial<ConversationInput> | undefined
      return typeof face?.setDraft === 'function' && typeof face.state?.getSnapshot === 'function' ? face as ConversationInput : undefined
    } catch { return undefined }
  }
  const go = (params: AssetNavParams): void => {
    try { (ctx.get('sidebarRight') as { openTab?: (kind: string, options?: { params?: unknown }) => void } | undefined)?.openTab?.(ASSET_KIND, { params }) } catch (error) { ctx.logger.warn('asset-manager: openTab failed', error) }
  }
  const followerHost = followerHostOf(name => (ctx.get.bind(ctx) as (key: string) => unknown)(name))
  if (followerHost !== undefined) ctx.effect(() => startNavFollower(followerHost, { kinds: [ASSET_KIND], open: destination => { go(destination.params as unknown as AssetNavParams) } }), 'asset-manager: destination follower')
  let sessionActivity: SessionActivity | undefined
  ctx.inject(['uiSession:sessionStatus'], statusCtx => {
    sessionActivity = statusCtx.get('uiSession:sessionStatus')
    statusCtx.effect(() => () => { sessionActivity = undefined }, 'asset-manager: session status')
  })
  const face = (sessionId: SessionId) => ({
    dashboard: (portfolioId?: string, institution?: string) => remote.dashboard({ ...(portfolioId === undefined ? {} : { portfolioId }), ...(institution === undefined ? {} : { institution }) }),
    performance: (portfolioId: string) => remote.performance({ portfolioId }),
    valuation: (portfolioId?: string, institution?: string) => remote.valuation({ ...(portfolioId === undefined ? {} : { portfolioId }), ...(institution === undefined ? {} : { institution }) }),
    refreshValuation: (portfolioId?: string, institution?: string) => remote.refreshValuation({ ...(portfolioId === undefined ? {} : { portfolioId }), ...(institution === undefined ? {} : { institution }) }),
    quoteSettings: () => remote.quoteSettings(),
    saveQuoteSettings: (autoUpdate: boolean) => remote.saveQuoteSettings({ autoUpdate }),
    saveStockApiKey: (request: { apiKey: string }) => remote.saveStockApiKey(request),
    removeStockApiKey: () => remote.removeStockApiKey(),
    listSnapshots: (portfolioId?: string, limit?: number) => remote.listSnapshots({ ...(portfolioId === undefined ? {} : { portfolioId }), ...(limit === undefined ? {} : { limit }) }),
    getSnapshot: (id: string) => remote.getSnapshot({ id }),
    listOperations: (request?: { portfolioId?: string; accountId?: string; limit?: number }) => remote.listOperations(request ?? {}),
    getOperation: (id: string) => remote.getOperation({ id }),
    editAccount: (request: Parameters<typeof remote.editAccount>[0]) => remote.editAccount(request),
    undoAccountEdit: (request: Parameters<typeof remote.undoAccountEdit>[0]) => remote.undoAccountEdit(request),
    listPortfolios: () => remote.listPortfolios(),
    createPortfolio: (request: { name: string; purpose?: string }) => remote.createPortfolio(request),
    listPlans: (portfolioId: string) => remote.listPlans({ portfolioId }),
    adoptPlan: (id: string) => remote.adoptPlan({ id }),
    discardPlan: (id: string) => remote.discardPlan({ id }),
    getDraft: (id: string) => remote.getDraft({ id }),
    refreshDraftValuation: (id: string) => remote.refreshDraftValuation({ id }),
    listOpenDrafts: (sessionId?: string) => remote.listOpenDrafts({ ...(sessionId === undefined ? {} : { sessionId }) }),
    resolveDraft: (id: string, keys: readonly string[]) => remote.resolveDraft({ id, keys }),
    setDraftInclusion: (id: string, included: boolean) => remote.setDraftInclusion({ id, included }),
    updateDraftAccount: (id: string, key: string, patch: import('../types.ts').AssetDraftAccountPatch) => remote.updateDraftAccount({ id, key, patch }),
    updateDraftPosition: (id: string, accountKey: string, positionKey: string, patch: import('../types.ts').AssetDraftPositionPatch) => remote.updateDraftPosition({ id, accountKey, positionKey, patch }),
    updateDraftCashflow: (id: string, cashflow: import('../types.ts').AssetCashflow) => remote.updateDraftCashflow({ id, cashflow }),
    confirmDraft: (id: string) => remote.confirmDraft({ id }),
    discardDraft: (id: string) => remote.discardDraft({ id }),
    undoSnapshot: (id: string) => remote.undoSnapshot({ id }),
    deleteAccount: (id: string) => remote.deleteAccount({ id }),
    resetLedger: () => remote.resetLedger(),
    saveProfile: (profile: Omit<import('../types.ts').AssetProfile, 'updatedAt'>) => remote.saveProfile(profile),
    readAttachment: (ref: import('../types.ts').AssetAttachmentRef) => remote.readAttachment(ref),
    isSessionRunning: (): boolean => {
      try { return sessionActivity?.getSnapshot().get(sessionId)?.running === true } catch { return false }
    },
    watchSessionRunning: (listener: () => void): (() => void) => {
      try { return sessionActivity?.subscribe(listener) ?? (() => undefined) } catch { return () => undefined }
    },
    sendPhotos: (files: readonly File[], text: string): boolean => {
      const input = inputFor(sessionId)
      const conversation = ctx.get('sessions')?.scope(sessionId)?.get('conversation') as ConversationDrafts | undefined
      if (input?.addAttachments === undefined || conversation?.createDrafts === undefined) return false
      try {
        const drafts = conversation.createDrafts(sessionId, files)
        input.setDraft(text)
        if (!input.addAttachments(drafts.map(draft => draft.id))) {
          conversation.releaseDraftAttachments?.(drafts)
          return false
        }
        return true
      } catch { return false }
    },
    primeConversation: (text: string): boolean => {
      const input = inputFor(sessionId)
      if (input === undefined) return false
      const current = input.state.getSnapshot().draft
      input.setDraft(current.trim() === '' ? text : `${current}\n\n${text}`)
      releaseInteraction()
      return true
    },
  })
  const pluginInventory = ctx.get('remote:pluginInventory') as { list: () => Promise<RemoteResult<AssetPluginInventorySnapshot>> } | undefined
  const visibility = new AssetTabVisibility(ctx, pluginInventory)
  ctx.effect(() => {
    const toggle = new RegistrationToggle(() => ctx.sidebarRightTabs.register(assetDefinition(t as unknown as (key: string) => string)), () => visibility.show(mainSessionId(ctx.sessions.list.getSnapshot())))
    toggle.setReady(true)
    const unsubscribe = visibility.subscribe(() => { toggle.sync() })
    return () => { unsubscribe(); toggle.setReady(false) }
  }, 'asset-manager: tab visibility')
  if (remote) offerWorkbench(ctx, {
    id: 'assets', icon: IconAssets, owner: ASSET_TAB_ID, kind: ASSET_KIND, preset: 'dsh-assets', title: () => t('tab.label'),
    async list(ids) {
      const rows = ctx.sessions.list.getSnapshot().byId
      const linked = ids.filter(id => visibility.show(id as SessionId) &&
        (rows[id as SessionId]?.projectionValues as { agentPreset?: string } | undefined)?.agentPreset === 'dsh-assets')
      return projectRows('ledger', linked, {
        title: t('desk.ledger'),
        actions: [destination(t('desk.overview'), { view: 'overview' }), destination(t('desk.records'), { view: 'overview', tab: 'records' })],
      })
    },
  }, { options: { locale: NS, store: createAssetStore, inject: face }, component: AssetPanel })
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: ASSET_TAB_ID,
    locale: NS,
    store: createAssetStore,
    inject: face,
  }, AssetPanel)), 'asset-manager: sidebar panel')
  registerDestinationCards(
    (body, label) => { ctx.effect(body, label) },
    ctx.slots as unknown as { inject: (key: string, callback: () => () => void) => () => void; register: (options: Record<string, unknown>, component: unknown) => () => void },
    () => (ctx.get.bind(ctx) as (name: string) => unknown)('uiConversation') as { events?: { register?: (definition: unknown) => () => void } } | undefined,
    {
      owner: '@khorsheed/dsh-asset-manager',
      tools: ['asset_import', 'asset_profile'],
      locale: NS,
      face: () => ({
        copy: () => ({ kind: t('tab.label'), running: '正在整理资产', failed: '资产操作失败', open: '查看 →' }),
        go: () => destination => { go(destination.params as unknown as AssetNavParams) },
      }),
    },
  )
  return async () => { for (const dispose of disposers.reverse()) await dispose() }
}
