import { withProcessFileLock } from '../process-file-lock'
import type { McpOAuthStateBackendOptions } from './mcp-oauth-state-backend'
import { type OwnLayer, OwnLayerFile } from './mcp-oauth-store-file'

/** As long as a sign-in write waits for another process's lock (mcp-oauth-state-backend.ts). */
const IMPORT_LOCK_WAIT_MS = 2_000

/**
 * Adds to the store the sign-ins and sign-outs of `imported`, an older version's keychain-sealed
 * store the desktop app opened (ADR 0090), under the store's cross-process lock. A key the store
 * already has, signed in or out since, keeps its own, unless `replace` is set (the keychain-sealed
 * store was written again after its move): then each key `imported` has takes its sign-in or
 * sign-out, and the store's other keys stay. True when it changed any.
 */
export async function importMcpOAuthLayer(
  options: McpOAuthStateBackendOptions,
  imported: OwnLayer,
  replace = false,
) {
  const warn: NonNullable<McpOAuthStateBackendOptions['onWarning']> = (message, context) =>
    options.onWarning?.(message, context)
  return withProcessFileLock(
    options.storePath,
    async () => {
      const file = new OwnLayerFile(options, warn)
      const layer = await file.read()
      if (!layer) {
        throw new Error(
          'OpenWaggle MCP sign-ins cannot be decrypted right now, so the moved ones were not saved.',
        )
      }
      const kept = (key: string) => !replace && (key in layer.states || key in layer.tombstones)
      let added = false
      for (const [key, state] of Object.entries(imported.states)) {
        if (kept(key)) continue
        layer.states[key] = state
        delete layer.tombstones[key]
        added = true
      }
      for (const [key, hash] of Object.entries(imported.tombstones)) {
        if (kept(key)) continue
        layer.tombstones[key] = hash
        delete layer.states[key]
        added = true
      }
      if (added) await file.write(layer)
      return added
    },
    { waitUntilAvailable: true, maxWaitMs: options.lockWaitMs ?? IMPORT_LOCK_WAIT_MS },
  )
}
