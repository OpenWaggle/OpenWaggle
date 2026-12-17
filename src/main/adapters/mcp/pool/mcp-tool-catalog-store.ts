/**
 * Where the MCP tool catalogs are kept (D1.3): one private file per catalog key, or memory.
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { parseJsonUnknown, Schema, safeDecodeUnknown, unknownField } from '@shared/schema'
import { createLogger } from '../../../logger'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { fileText, writeFileAtomically } from '../../platform-file-access'
import {
  failureMessage,
  isPlatformFailure,
  withFileSystem,
} from '../../../platform/platform-file-errors'

const logger = createLogger('mcp-tool-catalogs')

function errorText(error: unknown) {
  return failureMessage(error)
}

/** A catalog older than this is not served: the server starts and the catalog is refreshed. */
export const MCP_TOOL_CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1_000

const CatalogSchema = Schema.Struct({
  version: Schema.Literal(1),
  initialize: unknownField,
  toolsPages: Schema.Record(Schema.String, Schema.Unknown),
  savedAt: Schema.Number,
})
export type McpToolCatalog = Omit<typeof CatalogSchema.Type, 'version'>

/**
 * A catalog per key. None of these reject: a catalog that cannot be read is not there, and one
 * that cannot be saved or removed is logged. A key's operations take effect in the order they
 * were called, so a read after a write sees it.
 */
export interface McpToolCatalogStore {
  readonly read: (key: string) => Promise<McpToolCatalog | undefined>
  readonly write: (key: string, catalog: McpToolCatalog) => Promise<void>
  readonly forget: (key: string) => Promise<void>
}

/**
 * Catalogs hold server instructions (sometimes an account or tenant name), so they are private to
 * the user like the rest of `<userData>/mcp` (review R5 P3-2).
 */
const CATALOG_DIRECTORY_MODE = 0o700
const CATALOG_FILE_MODE = 0o600
/** Old catalogs checked at once when pruning; a folder holds one per server and project. */
const PRUNE_CONCURRENCY = 8

/**
 * Removes catalogs too old to be served (and temporary files a crash left), which nothing reads
 * again: a removed server, an edited configuration, or a deleted project leaves one behind.
 */
export async function pruneMcpToolCatalogs(directory: string, now: number = Date.now()) {
  let names: string[]
  try {
    names = await withFileSystem((fs) => fs.readDirectory(directory))
  } catch {
    return
  }
  const path = platformPath()
  const prunable = names.filter((name) => name.endsWith('.json') || name.endsWith('.tmp'))
  // One run for the folder: each file is checked and removed on its own, a few at a time.
  await withFileSystem((fs) =>
    Effect.forEach(
      prunable,
      (name) => {
        const file = path.join(directory, name)
        return fs.stat(file).pipe(
          Effect.flatMap(({ mtime }) => {
            const modifiedAt = Option.match(mtime, {
              onNone: () => now,
              onSome: (at) => at.getTime(),
            })
            return now - modifiedAt >= MCP_TOOL_CATALOG_MAX_AGE_MS
              ? fs.remove(file, { force: true })
              : Effect.void
          }),
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn('Could not prune an MCP tool catalog', {
                file: name,
                error: errorText(error),
              }),
            ),
          ),
        )
      },
      { concurrency: PRUNE_CONCURRENCY, discard: true },
    ),
  )
}

/** Runs each key's operations one after another, in the order they were called. */
function keyQueue() {
  const tails = new Map<string, Promise<unknown>>()
  return <A>(key: string, operation: () => Promise<A>) => {
    const run = (tails.get(key) ?? Promise.resolve()).then(operation)
    const tail = run.catch(() => undefined)
    tails.set(key, tail)
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key)
    })
    return run
  }
}

function decodeCatalog(key: string, text: string) {
  try {
    const decoded = safeDecodeUnknown(CatalogSchema, parseJsonUnknown(text))
    if (decoded.success) {
      const { version: _version, ...catalog } = decoded.data
      return catalog
    }
    logger.warn('An MCP tool catalog has an unknown shape; it is ignored', { key })
  } catch (error) {
    logger.warn('An MCP tool catalog is not valid JSON; it is ignored', {
      key,
      error: errorText(error),
    })
  }
  return undefined
}

/** One file per catalog key under `directory`. */
export function fileBackedMcpToolCatalogStore(directory: () => string) {
  const file = (key: string) => platformPath().join(directory(), `${key}.json`)
  const queued = keyQueue()
  // Once per Host, at its first write: by then the directory is known to be in use.
  let pruned = false
  return {
    read: (key) =>
      queued(key, async () => {
        let text: string
        try {
          text = await runPlatformEffect(fileText(file(key)))
        } catch (error) {
          // No catalog yet is the usual case; anything else turns lazy start off for the server.
          if (!isPlatformFailure(error, 'NotFound')) {
            logger.warn('Could not read an MCP tool catalog', { key, error: errorText(error) })
          }
          return undefined
        }
        return decodeCatalog(key, text)
      }),
    write: (key, catalog) =>
      queued(key, async () => {
        try {
          // Replaced whole, so a concurrent read sees the old or the new catalog.
          await runPlatformEffect(
            writeFileAtomically(file(key), JSON.stringify({ version: 1, ...catalog }), {
              mode: CATALOG_FILE_MODE,
              directoryMode: CATALOG_DIRECTORY_MODE,
            }),
          )
        } catch (error) {
          // Not cached: the server starts with its Session next time too.
          logger.warn('Could not save an MCP tool catalog', { key, error: errorText(error) })
        }
        if (!pruned) {
          pruned = true
          void pruneMcpToolCatalogs(directory())
        }
      }),
    forget: (key) =>
      queued(key, async () => {
        try {
          await withFileSystem((fs) => fs.remove(file(key), { force: true }))
        } catch (error) {
          // A catalog that stays is still checked against its server when the server starts.
          logger.warn('Could not forget an MCP tool catalog', { key, error: errorText(error) })
        }
      }),
  } satisfies McpToolCatalogStore
}

/** An in-memory store, for tests and Hosts without user data. */
export function memoryMcpToolCatalogStore() {
  const catalogs = new Map<string, McpToolCatalog>()
  return {
    read: async (key) => catalogs.get(key),
    write: async (key, catalog) => {
      catalogs.set(key, catalog)
    },
    forget: async (key) => {
      catalogs.delete(key)
    },
  } satisfies McpToolCatalogStore
}
