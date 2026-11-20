import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { AssetNavParams } from '../nav-line.ts'
import { IconAssets } from './icons.tsx'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap { 'asset-manager': AssetNavParams }
}

export const ASSET_KIND = 'asset-manager'
export const ASSET_TAB_ID = '@khorsheed/dsh-asset-manager'

export function assetDefinition(t: (key: string) => string): SidebarRightTabDefinition {
  return {
    id: ASSET_TAB_ID,
    kind: ASSET_KIND,
    title: () => t('tab.label'),
    guide: [{ id: ASSET_KIND, order: 64, title: () => t('tab.label'), description: () => t('guide.description'), icon: IconAssets }],
  }
}
