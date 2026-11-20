import type { ReactNode } from 'react'
import {
  IconCheckOutlineMedium,
  IconChevronDownOutlineMedium,
  IconDataOutlineMedium,
  IconDatabaseOutlineMedium,
  IconGoalOutlineMedium,
  IconPlusOutlineMedium,
  IconRefreshOutlineMedium,
  IconTrashOutlineMedium,
  IconUploadOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives'

interface IconProps { size?: number | undefined; className?: string | undefined }

export function IconAssets({ size = 16, className }: IconProps): ReactNode { return <IconDataOutlineMedium size={size} className={className} /> }
export function IconPlus({ size = 16, className }: IconProps): ReactNode { return <IconPlusOutlineMedium size={size} className={className} /> }
export function IconRefresh({ size = 16, className }: IconProps): ReactNode { return <IconRefreshOutlineMedium size={size} className={className} /> }
export function IconImage({ size = 16, className }: IconProps): ReactNode { return <IconUploadOutlineMedium size={size} className={className} /> }
export function IconCheck({ size = 16, className }: IconProps): ReactNode { return <IconCheckOutlineMedium size={size} className={className} /> }
export function IconTarget({ size = 16, className }: IconProps): ReactNode { return <IconGoalOutlineMedium size={size} className={className} /> }
export function IconTrash({ size = 16, className }: IconProps): ReactNode { return <IconTrashOutlineMedium size={size} className={className} /> }
export function IconChevronDown({ size = 16, className }: IconProps): ReactNode { return <IconChevronDownOutlineMedium size={size} className={className} /> }
export function IconEmptyAssets({ size = 58, className }: IconProps): ReactNode { return <IconDatabaseOutlineMedium size={size} className={className} /> }
