/**
 * Kimi scoped-home MCP config injection for the member bridge. Kimi declares
 * stdio MCP servers in `$KIMI_CODE_HOME/mcp.json` (`mcpServers` map); the file
 * is read once per CLI session start, and edits never interrupt an open
 * session. The bridge has one stable server key and only static coordinates
 * in this file. Each CLI process and its MCP children inherit the run's token
 * through the process environment, so concurrent runs cannot overwrite one
 * another's identity. Stale family entries are pruned on every write;
 * user-declared servers are preserved verbatim.
 * @module @khorsheed/dsh-local-agent-kimi/member-bridge-config
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Kimi's user-level MCP config filename inside the scoped home. */
const MCP_CONFIG_FILENAME = 'mcp.json'

/** The member bridge's per-call bound: as long as a question card waits for the human (30 min). */
export const MEMBER_TOOL_TIMEOUT_MS = 30 * 60_000

/** The bridge's stable server key; per-process environments own member isolation. */
export const MEMBER_BRIDGE_SERVER_KEY = 'dsh-member'

/** Historical per-run keys used only hexadecimal token or member-id suffixes. */
const MEMBER_BRIDGE_LEGACY_SERVER_KEY = /^dsh-member-[0-9a-f-]+$/i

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
 * Declare the member bridge's static coordinates: the member's stable server
 * entry and prune historical per-run entries. The entry carries no run token,
 * so concurrent writes are idempotent and an open session can keep using it.
 * @param homeDir - the kimi scoped home.
 * @param key - the bridge's server key ({@link MEMBER_BRIDGE_SERVER_KEY}).
 * @param command - the bridge spawn command (`node` + entry path).
 * @param env - static bridge environment (socket path, never a run token).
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
    if (MEMBER_BRIDGE_LEGACY_SERVER_KEY.test(name) && name !== key) delete servers[name]
  }
  // A bridge call may wait for the human (ask_user_question, a mode tool's
  // approval): kimi's 60s MCP default fails it first and the answer is lost.
  servers[key] = { command: command.command, args: command.args, env, toolTimeoutMs: MEMBER_TOOL_TIMEOUT_MS }
  writeMcpConfig(file, { ...config, mcpServers: servers })
}
