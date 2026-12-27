export interface WorkspaceDirectoryRecord {
  readonly path?: string
  readonly defaultEnvironmentId?: string
}

export interface WorkspaceDirectoryRegistry {
  readonly environments?: {
    mainDirectory(id: string): string | undefined
  }
}

/** Read the pre-0.4 workspace path or the default environment's main directory. */
export function mainWorkspaceDirectory(
  registry: WorkspaceDirectoryRegistry | undefined,
  workspace: WorkspaceDirectoryRecord | undefined,
): string | undefined {
  if (workspace?.path !== undefined) return workspace.path
  if (workspace?.defaultEnvironmentId === undefined) return undefined
  return registry?.environments?.mainDirectory(workspace.defaultEnvironmentId)
}
