/** The package-runner probe entry (mcp-package-runner-probe-entry.ts): where it is and what it prints. */

/**
 * The file the main build emits the probe to, beside the main bundle. `.cjs`, so the user's Node
 * runs it as CommonJS whatever `package.json` it finds above it.
 */
export const MCP_PACKAGE_RUNNER_PROBE_FILE_NAME = 'mcp-package-runner-probe-entry.cjs'

/** What the probe prints: the runner's PATH, and the `node` it would run a JavaScript bin with. */
export interface PackageRunnerProbeOutput {
  readonly path: string
  readonly node: string
}
