/** Presentation shared by the target and the member editor. Authorization uses the authenticated principal. */
export const avatarChoices = ['', '🌱', '🌙', '🎮', '🪐'] as const
export type Profile = { name: string; avatar: string }
export type OwnerProfile = Profile & { since: number }
export const defaultOwner: Profile = { name: '管理员', avatar: '' }
export function avatarOf(profile: Profile) {
  return profile.avatar || Array.from(profile.name)[0]?.toUpperCase() || '·'
}
