import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { AssetNavParams } from '../nav-line.ts'

export interface AssetClientState {
  stack: AssetNavParams[]
  rev: number
}
export type AssetClientActions = {
  land: (draft: AssetClientState, params: AssetNavParams) => void
  back: (draft: AssetClientState) => void
  home: (draft: AssetClientState) => void
  refresh: (draft: AssetClientState) => void
}

export function createAssetStore(): EngineStoreHandle<AssetClientState, AssetClientActions> {
  return defineStore({
    init: (): AssetClientState => ({ stack: [{ view: 'overview' }], rev: 0 }),
    actions: {
      land: (draft, params) => {
        if (params.view === 'overview') draft.stack = [params]
        else draft.stack = [{ view: 'overview' }, params]
        draft.rev += 1
      },
      back: draft => {
        if (draft.stack.length > 1) draft.stack.pop()
        draft.rev += 1
      },
      home: draft => { draft.stack = [{ view: 'overview' }]; draft.rev += 1 },
      refresh: draft => { draft.rev += 1 },
    },
  })
}
