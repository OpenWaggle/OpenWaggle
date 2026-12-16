/**
 * Where the MCP package-runner probe entry runs from: beside the main bundle, as
 * process-entry-paths.ts places the other entries. A module of its own, so only the MCP adapters
 * that start the probe load its job module.
 */
import path from 'node:path'
import { MCP_PACKAGE_RUNNER_PROBE_FILE_NAME } from '../mcp/runtime/mcp-package-runner-probe-job'

/** A user's Node runs it, so the caller names its unpacked copy (`asarUnpackedPath`). */
export function mcpPackageRunnerProbePath() {
  return path.join(__dirname, MCP_PACKAGE_RUNNER_PROBE_FILE_NAME)
}
