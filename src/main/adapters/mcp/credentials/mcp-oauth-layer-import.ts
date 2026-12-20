import * as Equal from 'effect/Equal'
import { retryOnceWhenProcessFileLockLost, withProcessFileLock } from '../process-file-lock'
import type { McpOAuthStateBackendOptions } from './mcp-oauth-state-backend'
import { type OwnLayer, OwnLayerFile } from './mcp-oauth-store-file'

/** As long as a sign-in write waits for another process's lock (mcp-oauth-state-backend.ts). */
const IMPORT_LOCK_WAIT_MS = 2_000

/**
 * Adds to the store the sign-ins and sign-outs of `imported`, an older version's keychain-sealed
 * store the desktop app opened (ADR 0090), under the store's cross-process lock. A key the store
 * already has, signed in or out since, keeps its own. With `replaceUnchangedSince` (the
 * keychain-sealed store was written again after its move, recorded at that time), a key `imported`
 * has takes its sign-in or sign-out unless this store signed it in or out after that time
 * (`OwnLayer.writtenAt`): a sign-in the Host made or refreshed since the move stays, and an older
 * one never comes back over it. The store's other keys stay. True when it changed any. An import
 * whose lock was lost runs once more over the store read again.
 */
export async function importMcpOAuthLayer(
  options: McpOAuthStateBackendOptions,
  imported: OwnLayer,
  replaceUnchangedSince?: number,
) {
  const warn: NonNullable<McpOAuthStateBackendOptions['onWarning']> = (message, context) =>
    options.onWarning?.(message, context)
  const importOnce = () =>
    withProcessFileLock(
      options.storePath,
      async () => {
        const file = new OwnLayerFile(options, warn)
        const layer = await file.read()
        if (!layer) {
          throw new Error(
            'OpenWaggle MCP sign-ins cannot be decrypted right now, so the moved ones were not saved.',
          )
        }
        const kept = (key: string) =>
          replaceUnchangedSince === undefined
            ? key in layer.states || key in layer.tombstones
            : (layer.writtenAt?.[key] ?? 0) > replaceUnchangedSince
        let changed = false
        const take = (
          key: string,
          state: { readonly state: unknown } | { readonly hash: string },
        ) => {
          if (kept(key)) return
          const same =
            'state' in state
              ? !(key in layer.tombstones) && Equal.equals(layer.states[key], state.state)
              : !(key in layer.states) && layer.tombstones[key] === state.hash
          if (same) return
          // The key now holds the moved value, which the store did not write itself.
          if (layer.writtenAt) delete layer.writtenAt[key]
          if ('state' in state) {
            layer.states[key] = state.state
            delete layer.tombstones[key]
          } else {
            layer.tombstones[key] = state.hash
            delete layer.states[key]
          }
          changed = true
        }
        for (const [key, state] of Object.entries(imported.states)) take(key, { state })
        for (const [key, hash] of Object.entries(imported.tombstones)) take(key, { hash })
        if (changed) await file.write(layer)
        return changed
      },
      { waitUntilAvailable: true, maxWaitMs: options.lockWaitMs ?? IMPORT_LOCK_WAIT_MS },
    )
  // Imported again over the store read again; a lost import that changed it changed it too.
  return retryOnceWhenProcessFileLockLost(importOnce, (lost, retried) => retried || lost === true)
}
