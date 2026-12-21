import type { ExtensionMainActivate } from '@openwaggle/extension-sdk'
import { openNotebookDatabase } from '../shared/notebook-database.ts'
import { createHandbookProvider } from './handbook-provider.ts'
import { createNotebookProvider, type NotebookDatabase } from './notebook-provider.ts'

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
  return () => {
    for (const stop of unregister) stop()
  }
}
