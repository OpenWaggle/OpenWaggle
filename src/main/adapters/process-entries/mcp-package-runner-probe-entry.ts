/**
 * The package-runner probe (D1.2): a package runner (`npx`, `npm exec`, `pnpm dlx`, `bunx`) runs it
 * with the user's own `node`, through the same PATH it gives the package's bin, and it prints that
 * PATH and the `node` it ran under as one JSON line (mcp-package-runner-bypass.ts reads it). The
 * main build emits it as `MCP_PACKAGE_RUNNER_PROBE_FILE_NAME` (scripts/vite/main-worker-entries.ts)
 * and the packaged app unpacks it from app.asar, which the user's Node cannot read.
 */
import type { PackageRunnerProbeOutput } from '../mcp/runtime/mcp-package-runner-probe-job.ts'

const output: PackageRunnerProbeOutput = {
  path: process.env.PATH ?? process.env.Path ?? '',
  node: process.execPath,
}
process.stdout.write(JSON.stringify(output))
