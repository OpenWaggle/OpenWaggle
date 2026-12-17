import { MCP_CONFIG } from '@shared/constants/mcp'
import { appPaths } from '../../../desktop-shell/app-paths'
import { platformPath } from '../../../platform/platform-services'
import { homeDirectory } from '../../platform/platform-info'

/**
 * Where this build keeps its encrypted MCP state: its user data (ADR 0032), so a dev and a release
 * build, which encrypt with different keys, never read or replace each other's sign-ins and
 * secrets.
 */
export function mcpBuildStateDirectory() {
  return platformPath().join(appPaths.userData(), 'mcp')
}

/** `~/.openwaggle/mcp`, which every build shared before; still the home of `mcp.log`. */
export function sharedMcpStateDirectory() {
  return platformPath().join(homeDirectory(), ...MCP_CONFIG.GLOBAL_STATE_DIR)
}
