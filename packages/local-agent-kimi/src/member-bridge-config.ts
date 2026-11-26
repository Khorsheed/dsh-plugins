/**
 * Kimi scoped-home MCP config injection for the member bridge. Kimi declares
 * stdio MCP servers in `$KIMI_CODE_HOME/mcp.json` (`mcpServers` map); the file
 * is read once per CLI session start, and edits never interrupt an open
 * session. The bridge has one stable server key while its token rotates per
 * run, so a resumed conversation never has to rediscover renamed tools. Each
 * CLI process carries its own member's token; the key is not an identity or
 * authorization boundary. Stale family entries are pruned on every write;
 * user-declared servers are preserved verbatim.
 * @module @khorsheed/dsh-local-agent-kimi/member-bridge-config
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Kimi's user-level MCP config filename inside the scoped home. */
const MCP_CONFIG_FILENAME = 'mcp.json'

/** The member bridge's per-call bound: as long as a question card waits for the human (30 min). */
export const MEMBER_TOOL_TIMEOUT_MS = 30 * 60_000

/** The bridge's stable server key; per-run tokens own member isolation. */
export const MEMBER_BRIDGE_SERVER_KEY = 'dsh-member'

/** Prefix marking both the current bridge entry and historical per-member entries. */
export const MEMBER_BRIDGE_SERVER_PREFIX = MEMBER_BRIDGE_SERVER_KEY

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
 * @param key - the bridge's server key ({@link MEMBER_BRIDGE_SERVER_KEY}).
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
