import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from './index.ts'
import { AssetImageRefCache } from './image-refs.ts'
import { assetToolDefinitions, ASSET_TOOL_NAMES } from './tools.ts'

const PACKAGE_NAME = '@khorsheed/dsh-asset-manager'
const definePluginTool = <T extends object>(def: T): T => Object.assign(def, {
  [Symbol.for('dsh.tool.origin')]: { channel: 'plugin', owner: PACKAGE_NAME },
})

export interface AssetToolConfig { tools?: 'all' | 'none' }
export const Config: z = z.object({ tools: z.union([z.const('all'), z.const('none')]).default('all') })
export const name = 'asset-manager-tool'
export const inject = ['assetManager']

export const ASSET_PROMPT = `Asset-manager rules:

- asset_read is the only source of ledger truth. Use current accounts and operation events, not memory or source snapshots alone. Quote/FX refresh is host-side; analysis reads cached valuations.
- Screenshots create or revise a draft through asset_import; never claim an update before the user confirms it in the sidebar. Before revising, read view=drafts and reuse the full draftId and stable account keys while retaining previous accounts. Omitted accounts and positions stay unchanged. Confirmed snapshots are immutable: ask the user to undo to reopen, explicitly start a new import, or correct the current account in the sidebar with a new operation event.
- Follow asset_import's account and position field contract. Never guess amounts, currency units, account ids, institutions or security identifiers. Mark unclear inputs needsReview/unitUnknown. Account totals include positions; summary rows and missing positions are never added as assets.
- Preselect concrete assetClass on any reasonable basis, even at low confidence; keep reason/confidence and needsReview. Use unknown only with no basis, not just missing holdings or allocations.
- Separate dated ledger facts, cached valuation, web evidence, inference and advice. Balance change is not return: subtract external net cashflow and exclude internal transfers. Holding profit is not a return rate. Never annualize one valuation or invent missing history. Report the service's TWR/XIRR, drawdown and category contribution only when complete; otherwise report its insufficiency. Distinguish product-currency, FX and base-currency effects, and never rewrite old snapshots with current FX.`

interface PromptRegistry {
  section(section: { name: string; order: number; text: string }): () => void
  context(context: { name: string; order: number; text: () => string }): () => void
}

export function apply(ctx: Context, config: AssetToolConfig = {}): void {
  const service = ctx.get('assetManager')
  if (service === undefined || (config.tools ?? 'all') === 'none') return
  const images = new AssetImageRefCache()
  ctx.on('session/event' as never, ((session: { id: unknown }, event: { type?: unknown; data?: unknown }) => {
    images.observe(String(session.id), event)
  }) as never)
  ctx.inject(['tools'], toolsCtx => {
    for (const definition of assetToolDefinitions(service, images)) {
      toolsCtx.effect(() => toolsCtx.tools.register(definePluginTool(definition)), `${PACKAGE_NAME}: ${definition.name} tool`)
    }
  })
  ctx.inject(['systemPrompt'], promptCtx => {
    const prompt = promptCtx.get('systemPrompt') as PromptRegistry | undefined
    if (prompt === undefined) return
    prompt.section({ name: 'tool:asset-manager', order: 116, text: ASSET_PROMPT })
    prompt.context({
      name: 'asset-manager:state',
      order: 650,
      text: () => {
        const dashboard = service.dashboard()
        const drafts = service.state.drafts.filter(draft => draft.status === 'open').length
        return `Asset manager: ${dashboard.accounts.length} accounts, ${dashboard.trend.length} snapshot batches, ${drafts} open import drafts. Read details with asset_read.`
      },
    })
  })
}

export { assetToolDefinitions, ASSET_TOOL_NAMES }
