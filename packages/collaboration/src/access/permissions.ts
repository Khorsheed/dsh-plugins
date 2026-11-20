/** Product permissions shared by the target policy and its editor. Never accept RPC names from a client. */
export const PERMISSIONS = {
  'sessions.read': ['查看对话', 'Read conversations'],
  'sessions.write': ['参与对话', 'Participate in conversations'],
  'sessions.create': ['在获授权工作区新建会话', 'Create conversations in granted workspaces'],
  'workspaces.read': ['查看工作区', 'Read workspaces'],
  'canvas.read': ['查看会话绑定画布的文字卡片', 'Read text cards on bound session canvases'],
  'canvas.edit': ['编辑会话绑定画布的文字卡片', 'Edit text cards on bound session canvases'],
  'game.tune': ['调整工作区游戏参数', 'Tune workspace games'],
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
  /** Explicit invitations. Older grants keep their original scope and operations. */
  memberWorkspaces?: string[]
  sharedSessions?: string[]
  permissions: Permission[]
  sessions: string[]
  workspaces: string[]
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
export const emptyGrant = (): PermissionGrant => ({ permissions: [], sessions: [], workspaces: [], settings: [], credentials: [] })
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export function parseGrant(input: unknown): PermissionGrant {
  if (!isObject(input) || Object.keys(input).some(k => !['permissions', 'sessions', 'workspaces', 'settings', 'credentials', 'memberWorkspaces', 'sharedSessions'].includes(k))) throw Error('invalid-grant')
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
  return { ...(input.memberWorkspaces === undefined ? {} : { memberWorkspaces: strings('memberWorkspaces') }),
    ...(input.sharedSessions === undefined ? {} : { sharedSessions: strings('sharedSessions') }),
    permissions: permissions as Permission[], sessions: strings('sessions'), workspaces: strings('workspaces'), settings, credentials }
}
const actions = (namespace: string, methods: string[]) => methods.map(method => `${namespace}/${method}`)
const sessionRead = [...actions('session', ['list', 'search', 'page', 'events', 'observeEvent', 'observeProjections', 'state', 'observeState', 'wait', 'follow', 'projections']), 'workspace/follow']
const sessionWrite = [...actions('session', ['prompt', 'attachment', 'updateQueue', 'cancel', 'rename']), ...actions('workspace', ['archiveSession', 'unarchiveSession', 'pinSession', 'unpinSession'])]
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
  const result = legacyBindings(grant, directory)
  const workspaces = grant.memberWorkspaces ?? []
  if (workspaces.length) {
    result.push(...legacyBindings({ ...emptyGrant(), workspaces, permissions: [
      'sessions.read', 'sessions.write', 'sessions.create', 'workspaces.read', 'canvas.read', 'canvas.edit', 'game.tune',
    ] }, directory, true))
    for (const id of new Set(workspaces.flatMap(w => [...directory.sessionsIn(w)]))) {
      result.push({ resource: { kind: 'session', id }, role: { name: 'workspace-member-files', resource: 'session',
        actions: ['workspaceFiles/list', 'workspaceFiles/search', 'workspaceFiles/changes'] },
        condition: ({ args }) => !args || directory.fileRequestInWorkspace?.(workspaces, id, args)
          ? { kind: 'allow' } : { kind: 'deny', reason: 'outside-workspace' } })
    }
  }
  if (grant.sharedSessions?.length) {
    result.push({ resource: { kind: 'global' }, role: { name: 'shared-session-navigation', resource: 'global', actions: ['workspace/follow'] } })
    for (const id of directory.workspacesOfSessions?.(grant.sharedSessions) ?? []) {
      result.push({ resource: { kind: 'workspace', id }, role: { name: 'shared-session-navigation', resource: 'workspace', actions: ['workspace/follow'] } })
    }
    result.push(...legacyBindings({ ...emptyGrant(), sessions: grant.sharedSessions, permissions: ['sessions.read', 'canvas.read'] },
      { sessionsIn: () => [] }))
  }
  for (const id of grant.sharedSessions ?? []) result.push({ resource: { kind: 'session', id }, role: {
    name: 'shared-game', resource: 'session', actions: ['game/sessionGame', 'game/sessionBundle'],
  } })
  const invitedSessions = new Set([...(grant.sharedSessions ?? []), ...workspaces.flatMap(w => [...directory.sessionsIn(w)])])
  for (const id of invitedSessions) result.push({ resource: { kind: 'session', id }, role: { name: 'session-feedback', resource: 'session',
    actions: ['collaborationMembers/feedback', 'collaborationMembers/addFeedback'] } })
  return result
}

function legacyBindings(grant: PermissionGrant, directory: ResourceDirectory, scopedAttachments = false): Binding[] {
  const result: Binding[] = [], allowed = new Set(grant.permissions)
  const add = (name: string, resource: Resource, list: string[], condition?: Binding['condition']) => {
    if (list.length) result.push({ resource, role: { name, resource: resource.kind, actions: list }, ...(condition ? { condition } : {}) })
  }
  for (const p of grant.permissions) if (globalActions[p]) add(p, { kind: 'global' }, globalActions[p]!)
  const sessions = new Set(grant.sessions)
  for (const id of grant.workspaces) for (const session of directory.sessionsIn(id)) sessions.add(session)
  for (const id of directory.relatedSessions?.([...sessions]) ?? []) sessions.add(id)
  if (allowed.has('sessions.read')) {
    add('conversation-catalog', { kind: 'global' }, ['session/list', 'session/search', 'session/control', 'session/modelCatalog', 'session/canOpenWorkspacePath', 'commands/list', 'llm/listConfigurableProviders', 'llm/listProviders', 'agentPresets/list', 'permissionPresets/catalog'])
    for (const id of sessions) add('sessions.read', { kind: 'session', id }, [...sessionRead, ...conversationRead])
  }
  if (allowed.has('sessions.write')) for (const id of sessions) add('sessions.write', { kind: 'session', id }, [...sessionWrite.filter(action => !scopedAttachments || action !== 'session/attachment'), ...conversationWrite])
  if (allowed.has('sessions.read') && allowed.has('canvas.read')) {
    const directSessions = new Set([...grant.sessions, ...grant.workspaces.flatMap(id => [...directory.sessionsIn(id)])])
    for (const id of directSessions) {
      add('canvas.read', { kind: 'session', id }, ['canvas/sharedBoard'])
      if (allowed.has('canvas.edit')) add('canvas.edit', { kind: 'session', id }, ['canvas/editSharedCard'])
    }
  }
  if (allowed.has('workspaces.read') && allowed.has('sessions.read')) {
    // These Game operations resolve project ownership using the target workspace registry.
    // A standalone Session grant and inherited Room children do not grant workspace assets.
    for (const id of new Set(grant.workspaces.flatMap(workspace => [...directory.sessionsIn(workspace)]))) {
      add('workspace-game-play', { kind: 'session', id }, ['game/workspaceGames', 'game/workspaceBundle'])
      if (allowed.has('game.tune')) add('workspace-game-tune', { kind: 'session', id }, ['game/workspaceSetParam'])
    }
  }
  if (allowed.has('workspaces.read')) {
    add('workspace-catalog', { kind: 'global' }, ['workspace/follow'])
    for (const id of grant.workspaces) add('workspaces.read', { kind: 'workspace', id }, ['workspace/follow'])
  }
  const createCondition: Binding['condition'] = ({ args }) => {
    if (!args) return { kind: 'allow' } // Capability snapshot; concrete calls still validate every field below.
    const request = args.request
    // A caller-chosen sessionId can reuse an existing Session. Grant that ID separately first.
    return isObject(request) && typeof request.workspaceId === 'string' && grant.workspaces.includes(request.workspaceId)
      && request.cwd === undefined && (request.sessionId === undefined || (typeof request.sessionId === 'string' && sessions.has(request.sessionId)))
      ? { kind: 'allow' } : { kind: 'deny', reason: 'workspace-not-granted' }
  }
  if (allowed.has('sessions.create')) {
    add('sessions.create', { kind: 'global' }, ['session/create'], createCondition)
    for (const id of grant.workspaces) add('sessions.create', { kind: 'workspace', id }, ['session/create'], createCondition)
    for (const id of sessions) add('sessions.create', { kind: 'session', id }, ['session/create'], createCondition)
  }
  // This upstream endpoint also saves the host-wide default model. Conversation write alone must not grant it.
  if (allowed.has('sessions.write') && allowed.has('settings.write') && grant.settings.includes('agent-default-model')) {
    for (const id of sessions) add('select-default-model', { kind: 'session', id }, ['session/selectModel'])
  }
  const selected = (names: string[], field: string): Binding['condition'] => ({ args }) => !args || (typeof args[field] === 'string' && names.includes(args[field] as string))
    ? { kind: 'allow' } : { kind: 'deny', reason: 'configuration-not-granted' }
  if (allowed.has('settings.write') && grant.settings.length) add('settings.write', { kind: 'global' }, actions('settings', ['update', 'replace', 'mutate']), selected(grant.settings, 'ns'))
  if (allowed.has('credentials.read') && grant.credentials.length) add('credentials.read', { kind: 'global' }, ['credentials/describe'], ({ args }) => !args || (Array.isArray(args.refs) && args.refs.every(ref => typeof ref === 'string' && grant.credentials.includes(ref)))
    ? { kind: 'allow' } : { kind: 'deny', reason: 'credential-not-granted' })
  if (allowed.has('credentials.write') && grant.credentials.length) add('credentials.write', { kind: 'global' }, ['credentials/set', 'credentials/unset'], selected(grant.credentials, 'ref'))
  return result
}
