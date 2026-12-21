import type { ExtensionMainActivate, ExtensionSqliteDatabase } from '@openwaggle/extension-sdk'
import { openNotebookDatabase, readNotebookGeneration } from '../shared/notebook-database.ts'
import { createHandbookProvider } from './handbook-provider.ts'
import {
  createNotebookProvider,
  NOTEBOOK_PROVIDER_ID,
  type NotebookDatabase,
} from './notebook-provider.ts'

/** How often the main module looks for a Reset notebook made in the settings section. */
const RESET_POLL_INTERVAL_MS = 1000

async function openDatabase(sqlite: Parameters<typeof openNotebookDatabase>[0] | undefined) {
  if (sqlite === undefined) {
    return {
      kind: 'unavailable',
      message: 'This version of OpenWaggle has no extension SQLite.',
    } satisfies NotebookDatabase
  }
  try {
    return { kind: 'open', db: await openNotebookDatabase(sqlite) } satisfies NotebookDatabase
  } catch (error) {
    return {
      kind: 'unavailable',
      message: error instanceof Error ? error.message : 'The notebook database cannot be opened.',
    } satisfies NotebookDatabase
  }
}

/**
 * Calls `changed` when the settings section resets the notebook. The section runs in the window
 * and has no `sdk.memory`, so it bumps a generation in the shared database and the main module,
 * which watches it, tells OpenWaggle: the same path a file watcher takes for external edits.
 */
async function watchForReset(db: ExtensionSqliteDatabase, changed: () => void) {
  let seen = await readNotebookGeneration(db)
  let polling = false
  const timer = setInterval(() => {
    if (polling) return
    polling = true
    readNotebookGeneration(db)
      .then((generation) => {
        if (generation === seen) return
        seen = generation
        changed()
      })
      // A read that fails (the database closing as the extension stops) waits for the next tick.
      .catch(() => undefined)
      .finally(() => {
        polling = false
      })
  }, RESET_POLL_INTERVAL_MS)
  return () => clearInterval(timer)
}

/**
 * Registers the read-write `notebook` and the read-only `handbook` Memory providers. OpenWaggle
 * unregisters both when the extension stops, and closes the database.
 */
export const activate: ExtensionMainActivate = async ({ sdk }) => {
  const memory = sdk.memory
  if (memory === undefined) return undefined
  const database = await openDatabase(sdk.sqlite)
  const unregister = [
    memory.registerProvider(createNotebookProvider({ database, embeddings: sdk.embeddings })),
    memory.registerProvider(createHandbookProvider()),
  ]
  const stopWatching =
    database.kind === 'open'
      ? await watchForReset(database.db, () => memory.notifyChanged(NOTEBOOK_PROVIDER_ID))
      : () => undefined
  return () => {
    stopWatching()
    for (const stop of unregister) stop()
  }
}
