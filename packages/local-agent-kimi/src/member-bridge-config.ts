/**
 * Kimi scoped-home MCP config injection for the member bridge. Kimi declares
 * stdio MCP servers in `$KIMI_CODE_HOME/mcp.json` (`mcpServers` map); the file
 * is read once per CLI session start, and edits never interrupt an open
 * session. Each member has one stable server key while its bridge token rotates
 * per run, so a resumed conversation never has to rediscover renamed tools.
 * Stale family entries are pruned on every write; user-declared servers are
 * preserved verbatim.
 * @module @khorsheed/dsh-local-agent-kimi/member-bridge-config
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Kimi's user-level MCP config filename inside the scoped home. */
const MCP_CONFIG_FILENAME = 'mcp.json'

/** The member bridge's per-call bound: as long as a question card waits for the human (30 min). */
export const MEMBER_TOOL_TIMEOUT_MS = 30 * 60_000

/** Server-key prefix marking the family's bridge entries. */
export const MEMBER_BRIDGE_SERVER_PREFIX = 'dsh-member-'

/**
 * The member's stable MCP server key. Different members cannot overwrite one
 * another's entries, while sequential rounds of one member keep the same tool
 * names and rotate only the token in the entry's environment.
 * @param childSessionId - the member's stable dsh child session id.
 * @returns the mcp.json server key.
 */
export function memberBridgeServerKey(childSessionId: string): string {
  return `${MEMBER_BRIDGE_SERVER_PREFIX}${childSessionId.slice(0, 8)}`
}

interface McpConfig {
  mcpServers?: Record<string, unknown>
}

/** Read the scoped mcp.json; a missing or malformed file reads as empty. */
function readMcpConfig(file: string): McpConfig {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
  return parsed as McpConfig
}

/** Write the config back, preserving every non-family key. */
function writeMcpConfig(file: string, config: McpConfig): void {
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
}

/**
 * Declare the member bridge for one run: set the member's stable server entry
 * and prune other family entries (settled or crashed runs — an open session's
 * already-registered server is unaffected, per kimi's mid-session semantics).
 * Synchronous read-modify-write: single-process callers race-free by event
 * loop; the file is small and written once per run.
 * @param homeDir - the kimi scoped home.
 * @param key - the member's server key ({@link memberBridgeServerKey}).
 * @param command - the bridge spawn command (`node` + entry path).
 * @param env - the bridge environment (socket path + per-run token).
 */
export function injectMemberBridge(
  homeDir: string,
  key: string,
  command: { command: string; args: string[] },
  env: Record<string, string>,
): void {
  const file = join(homeDir, MCP_CONFIG_FILENAME)
  const config = readMcpConfig(file)
  const servers = { ...(config.mcpServers ?? {}) }
  for (const name of Object.keys(servers)) {
    if (name.startsWith(MEMBER_BRIDGE_SERVER_PREFIX) && name !== key) delete servers[name]
  }
  // A bridge call may wait for the human (ask_user_question, a mode tool's
  // approval): kimi's 60s MCP default fails it first and the answer is lost.
  servers[key] = { command: command.command, args: command.args, env, toolTimeoutMs: MEMBER_TOOL_TIMEOUT_MS }
  writeMcpConfig(file, { ...config, mcpServers: servers })
}

/**
 * Remove one run's bridge entry (settle path). When a newer run has already
 * replaced the member's entry, its different token is left untouched. Absent
 * entries and a missing config are no-ops.
 * @param homeDir - the kimi scoped home.
 * @param key - the member's server key.
 * @param expectedToken - the settling run's token, used to protect a newer run.
 */
export function removeMemberBridge(homeDir: string, key: string, expectedToken?: string): void {
  const file = join(homeDir, MCP_CONFIG_FILENAME)
  const config = readMcpConfig(file)
  if (config.mcpServers === undefined || !(key in config.mcpServers)) return
  const servers = { ...config.mcpServers }
  const entry = servers[key] as { env?: Record<string, unknown> } | undefined
  if (expectedToken !== undefined && entry?.env?.['DSH_MEMBER_TOKEN'] !== expectedToken) return
  delete servers[key]
  writeMcpConfig(file, { ...config, mcpServers: servers })
}
