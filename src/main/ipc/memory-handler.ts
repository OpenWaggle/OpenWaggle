import * as Effect from 'effect/Effect'
import { readChosenMemoryFile } from '../application/memory/note-import-sources'
import { browserWindowFromWebContents, showOpenDialog } from '../desktop-ui'
import type { OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import { hostHandle, typedHandle } from './typed-ipc'

const FOLDER_DIALOG: OpenDialogRequest = {
  title: 'Choose a folder for your notes',
  properties: ['openDirectory'],
}

const IMPORT_FILE_DIALOG: OpenDialogRequest = {
  title: 'Choose a Markdown file to import',
  buttonLabel: 'Review notes',
  filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
  properties: ['openFile'],
}

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/**
 * The Memory page (#622, ADR 0097): the notes page, the providers, copy and import the Session
 * Host serves, and the window's dialogs.
 */
export function registerMemoryHandlers() {
  hostHandle('memory:list-notes')
  hostHandle('memory:manage-notes')
  hostHandle('memory:activity-counts')
  hostHandle('memory:list-providers')
  hostHandle('memory:update-providers')
  hostHandle('memory:provider-notes-count')
  hostHandle('memory:copy-notes')
  hostHandle('memory:import-sources')
  hostHandle('memory:import-preview')
  hostHandle('memory:import-notes')
  // The file is on the person's computer, so the window reads it and the Host gets its text.
  typedHandle('memory:choose-import-file', (event) =>
    Effect.gen(function* () {
      const owner = browserWindowFromWebContents(event.sender)
      const result = yield* Effect.promise(() => showOpenDialog(owner, IMPORT_FILE_DIALOG))
      const chosen = result.canceled ? undefined : result.filePaths[0]
      if (chosen === undefined) return null
      return yield* Effect.tryPromise({ try: () => readChosenMemoryFile(chosen), catch: toError })
    }),
  )
  // A native dialog belongs to the window (ADR 0079); Settings saves the folder it returns.
  typedHandle('memory:select-folder', (event) =>
    Effect.gen(function* () {
      const owner = browserWindowFromWebContents(event.sender)
      const result = yield* Effect.promise(() => showOpenDialog(owner, FOLDER_DIALOG))
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }),
  )
}
