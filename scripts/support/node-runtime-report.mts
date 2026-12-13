/**
 * Prints `[process.execPath, process.versions.node]` as JSON, for `nodeRuntime()` under Bun
 * (node-runtime.ts), which starts the `node` on `PATH` with this file. Node runs it by path with its
 * types stripped, so it imports nothing.
 */
process.stdout.write(JSON.stringify([process.execPath, process.versions.node]))
