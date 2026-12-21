import * as Effect from 'effect/Effect'
import { getLiveWorktreeSpaceService } from './adapters/filesystem-worktree-space-service'
import { defaultSessionEmbeddingModel } from './adapters/multilingual-e5-session-embedding-model'
import { releaseParsedPiSessionFiles } from './adapters/pi/pi-parsed-session-file-cache'
import { hostBackgroundGate } from './application/host-background-gate'
import { createLogger } from './logger'
import { hostMcpConnectionPool } from './mcp-runtime-layers'

const logger = createLogger('host-idle-slim')
const BYTES_PER_MB = 1024 * 1024

/** Whether this Host has said it cannot collect; it says so once, not on every slim. */
let reportedMissingGc = false

/**
 * A full V8 collection, so the heap the Host no longer uses is returned. The Host launch command
 * passes `--expose-gc` to Node (HOST_NODE_EXPOSE_GC_OPTION), and an older version passed
 * `--js-flags=--expose-gc` to its Electron Host (HOST_EXPOSE_GC_SWITCH); a Host started without
 * it has no `gc`, and V8 trims on its own schedule. That Host logs it
 * once, so a slim that returns less memory than expected has its reason in the log.
 */
function collectHostGarbage() {
  const { gc } = globalThis
  if (gc !== undefined) {
    gc()
    return
  }
  if (reportedMissingGc) return
  reportedMissingGc = true
  logger.debug('Session Host slims without a full collection: it started without --expose-gc')
}

/**
 * Decision 4: a Session Host with no client attached keeps its idle grace (300 s by default) but
 * slims down at once: idle Sessions' MCP servers close (Sessions with a running Run keep theirs),
 * the embedding model process ends, parsed Pi session files are released, background discovery and indexing pause (the gate is closed),
 * and V8 collects. A client that attaches again finds everything starting on demand.
 */
export function installHostIdleSlim() {
  hostBackgroundGate.enable()
  return hostBackgroundGate.onSlim(async () => {
    await hostMcpConnectionPool.closeIdleSessions()
    await Effect.runPromise(getLiveWorktreeSpaceService().slim())
    defaultSessionEmbeddingModel.dispose()
    releaseParsedPiSessionFiles()
    collectHostGarbage()
    logger.info('Session Host slimmed down without clients', {
      rssMb: Math.round(process.memoryUsage().rss / BYTES_PER_MB),
    })
  })
}
