/** Product permissions shared by the target policy and its editor. Never accept RPC names from a client. */
export const PERMISSIONS = {
  'plugins.read': ['查看插件', 'Inspect plugins'],
  'plugins.toggle': ['启用／停用插件', 'Enable or disable plugins'],
  'plugins.install': ['安装／升级插件', 'Install or update plugins'],
  'plugins.remove': ['卸载插件', 'Remove plugins'],
  'settings.read': ['查看设置（密钥已隐藏）', 'Read redacted settings'],
  'settings.write': ['修改指定设置', 'Change selected settings'],
  'credentials.read': ['查看指定凭据是否已配置', 'Inspect selected credential status'],
  'credentials.write': ['配置／删除指定凭据', 'Set or delete selected credentials'],
  'automation.read': ['查看此宿主的自动化任务', 'Inspect host automation'],
  'automation.manage': ['管理此宿主的自动化任务', 'Manage host automation'],
  'members.read': ['查看成员和授权', 'Inspect members and grants'],
  'members.manage': ['管理成员和授权', 'Manage members and grants'],
} as const
export type Permission = keyof typeof PERMISSIONS
export interface PermissionGrant {
  memberWorkspaces: string[]
  sharedSessions: string[]
  permissions: Permission[]
  /** Exact settings namespaces, including plugin configuration namespaces. No wildcards. */
  settings: string[]
  /** Exact credential references. Raw credential values are never readable through the Remote. */
  credentials: string[]
}
export interface Resource { kind: 'global' | 'session' | 'workspace'; id?: string }
export interface Binding {
  resource: Resource
  role: { name: string; resource: Resource['kind']; actions: string[] }
  condition?: (request: { action: string; args?: Readonly<Record<string, unknown>> }) => { kind: 'allow' } | { kind: 'deny'; reason: string }
}
export interface ResourceDirectory {
  /** Read from the target's workspace registry, never from request-supplied paths. */
  sessionsIn(workspaceId: string): readonly string[]
  workspacesOfSessions?(ids: readonly string[]): readonly string[]
  fileRequestInWorkspace?(workspaces: readonly string[], sessionId: string, args: Readonly<Record<string, unknown>>): boolean
  /** Trusted, persisted child sessions sharing their parent working directory. */
  relatedSessions?(ids: readonly string[]): readonly string[]
}
export const emptyGrant = (): PermissionGrant => ({ permissions: [], memberWorkspaces: [], sharedSessions: [], settings: [], credentials: [] })
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export function parseGrant(input: unknown): PermissionGrant {
  if (!isObject(input) || Object.keys(input).some(k => !['permissions', 'settings', 'credentials', 'memberWorkspaces', 'sharedSessions'].includes(k))) throw Error('invalid-grant')
  const strings = (key: string) => {
    const value = input[key] ?? []
    if (!Array.isArray(value) || value.length > 1000 || value.some(v => typeof v !== 'string' || !v || v.length > 512 || /[\x00-\x1f\x7f*]/.test(v))) throw Error('invalid-grant')
    return [...new Set(value as string[])].sort()
  }
  const permissions = strings('permissions')
  if (permissions.some(p => !Object.hasOwn(PERMISSIONS, p))) throw Error('invalid-permission')
  const settings = strings('settings'), credentials = strings('credentials')
  // Membership is changed only through its own authority, never by replacing its config or entry credentials.
  if (settings.some(s => /collaboration/i.test(s)) || credentials.some(s => /collaboration/i.test(s))) throw Error('reserved-authority')
  return { memberWorkspaces: strings('memberWorkspaces'), sharedSessions: strings('sharedSessions'),
    permissions: permissions as Permission[], settings, credentials }
}
const actions = (namespace: string, methods: string[]) => methods.map(method => `${namespace}/${method}`)
const sessionRead = [...actions('session', ['list', 'search', 'page', 'events', 'observeEvent', 'observeProjections', 'state', 'observeState', 'wait', 'follow', 'projections']), 'workspace/follow']
const sessionWrite = [...actions('session', ['prompt', 'updateQueue', 'cancel', 'rename']), ...actions('workspace', ['archiveSession', 'unarchiveSession', 'pinSession', 'unpinSession'])]
const conversationRead = [
  'terminal/watch', 'job/list', 'session/control', 'commands/list', 'skills/list', 'goals/get', 'toolResults/watch', 'collaborationMembers/people',
  ...['activity', 'added', 'error', 'removed', 'status'].map(name => `event:api-session/${name}`),
  ...actions('room', ['getState', 'isRoom', 'getParticipants', 'listProviders', 'pendingCards']),
  ...actions('localAgentGateway', ['memberContext', 'memberOf', 'memberDirectory', 'followMemberDirectory', 'modelDirectory', 'followModelDirectory', 'followMemberOutput', 'followMembers', 'memberTools', 'memberBackgroundTasks', 'memberSubagentCalls', 'memberModel', 'memberConfiguration', 'followMemberConfiguration', 'memberInbox']),
]
const conversationWrite = [
  'fileUploads/upload',
  ...actions('room', ['postMessage', 'invite', 'updateMember', 'prepareMember', 'setCoordinator', 'removeMember', 'restoreMember', 'stopJob', 'continueInterrupted', 'stopInterrupted', 'setSettings', 'setTaskHint', 'planCommand', 'answerQuestion', 'answerApproval', 'confirmRelay', 'releaseReports', 'withdrawDelivery', 'dismissHelpNudge', 'dismissRelay', 'setGoal', 'cancel', 'cancelChild']),
  ...actions('localAgentGateway', ['promptMember', 'stopMember', 'controlMemberInbox', 'setMemberModel', 'selectMemberConfiguration', 'cancelMemberConfiguration', 'retryMemberConfiguration', 'reloadMemberTools']),
]
const pluginRead = actions('pluginManager', ['listBundles', 'listPlugins', 'readBundleDetail', 'listVersions', 'listVersionExemptions', 'registries'])
const globalActions: Partial<Record<Permission, string[]>> = {
  'plugins.read': [...pluginRead, 'pluginInventory/list', 'event:plugin-manager/changed'],
  'plugins.toggle': actions('pluginManager', ['setPluginEnabled', 'setBundleEnabled']),
  'plugins.install': actions('pluginManager', ['inspect', 'installBundle', 'updateBundle', 'waitForInstall', 'cancelInstall']),
  'plugins.remove': ['pluginManager/removeBundle'],
  'settings.read': ['settings/describe'],
  'automation.read': actions('schedule', ['catalog', 'list', 'view', 'history', 'deliveryLimits']),
  'automation.manage': actions('schedule', ['create', 'run', 'edit', 'deleteInactive']),
  'members.read': ['collaborationMembers/state', 'collaborationMembers/context'],
  'members.manage': ['collaborationMembers/update'],
}

/** Compile exact roles. A future upstream method is denied until explicitly reviewed here. */
export function permissionBindings(grant: PermissionGrant, directory: ResourceDirectory): Binding[] {
  const result: Binding[] = []
  const allowed = new Set(grant.permissions)
  const add = (name: string, resource: Resource, actions: string[], condition?: Binding['condition']) => {
    result.push({ resource, role: { name, resource: resource.kind, actions }, ...(condition ? { condition } : {}) })
  }
  const global: Resource = { kind: 'global' }
  for (const permission of allowed) {
    const methods = globalActions[permission]
    if (methods) add(permission, global, methods)
  }
  const workspaces = grant.memberWorkspaces
  const direct = new Set(workspaces.flatMap(id => [...directory.sessionsIn(id)]))
  const participating = new Set([...direct, ...(directory.relatedSessions?.([...direct]) ?? [])])
  const readable = new Set([...participating, ...grant.sharedSessions])
  if (workspaces.length || grant.sharedSessions.length) {
    add('conversation-catalog', global, ['session/list', 'session/search', 'session/control', 'session/modelCatalog', 'session/canOpenWorkspacePath', 'commands/list', 'llm/listConfigurableProviders', 'llm/listProviders', 'agentPresets/list', 'permissionPresets/catalog'])
    add('workspace-navigation', global, ['workspace/follow'])
    const parents = grant.sharedSessions.length ? directory.workspacesOfSessions?.(grant.sharedSessions) ?? [] : []
    for (const id of new Set([...workspaces, ...parents])) add('workspace-navigation', { kind: 'workspace', id }, ['workspace/follow'])
  }
  for (const id of readable) add('conversation', { kind: 'session', id }, [...sessionRead, ...conversationRead])
  for (const id of participating) add('participate', { kind: 'session', id }, [...sessionWrite, ...conversationWrite])
  for (const id of new Set([...direct, ...grant.sharedSessions])) add('session-sharing', { kind: 'session', id },
    ['canvas/sharedBoard', 'collaborationMembers/feedback', 'collaborationMembers/addFeedback'])
  for (const id of grant.sharedSessions) add('bound-game', { kind: 'session', id }, ['game/sessionGame', 'game/sessionBundle'])
  for (const id of direct) {
    const resource: Resource = { kind: 'session', id }
    add('workspace-project', resource, ['canvas/editSharedCard', 'game/workspaceGames', 'game/workspaceBundle', 'game/workspaceSetParam'])
    add('workspace-files', resource, ['workspaceFiles/list', 'workspaceFiles/search', 'workspaceFiles/changes'],
      ({ args }) => !args || directory.fileRequestInWorkspace?.(workspaces, id, args)
        ? { kind: 'allow' } : { kind: 'deny', reason: 'outside-workspace' })
  }
  if (workspaces.length) {
    const withinWorkspace: Binding['condition'] = ({ args }) => {
      if (!args) return { kind: 'allow' }
      const request = args.request
      return isObject(request) && typeof request.workspaceId === 'string' && workspaces.includes(request.workspaceId)
        && request.cwd === undefined && (request.sessionId === undefined || (typeof request.sessionId === 'string' && directory.sessionsIn(request.workspaceId).includes(request.sessionId)))
        ? { kind: 'allow' } : { kind: 'deny', reason: 'workspace-not-granted' }
    }
    add('create-session', global, ['session/create'], withinWorkspace)
    for (const id of workspaces) add('create-session', { kind: 'workspace', id }, ['session/create'], withinWorkspace)
    for (const id of direct) add('create-session', { kind: 'session', id }, ['session/create'], withinWorkspace)
  }
  if (allowed.has('settings.write') && grant.settings.includes('agent-default-model')) {
    for (const id of participating) add('select-default-model', { kind: 'session', id }, ['session/selectModel'])
  }
  const selected = (names: string[], field: string): Binding['condition'] => ({ args }) => !args || (typeof args[field] === 'string' && names.includes(args[field] as string))
    ? { kind: 'allow' } : { kind: 'deny', reason: 'configuration-not-granted' }
  if (allowed.has('settings.write') && grant.settings.length) add('settings.write', { kind: 'global' }, actions('settings', ['update', 'replace', 'mutate']), selected(grant.settings, 'ns'))
  if (allowed.has('credentials.read') && grant.credentials.length) add('credentials.read', { kind: 'global' }, ['credentials/describe'], ({ args }) => !args || (Array.isArray(args.refs) && args.refs.every(ref => typeof ref === 'string' && grant.credentials.includes(ref)))
    ? { kind: 'allow' } : { kind: 'deny', reason: 'credential-not-granted' })
  if (allowed.has('credentials.write') && grant.credentials.length) add('credentials.write', { kind: 'global' }, ['credentials/set', 'credentials/unset'], selected(grant.credentials, 'ref'))
  return result
}
