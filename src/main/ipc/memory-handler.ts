import * as Effect from 'effect/Effect'
import { browserWindowFromWebContents, showOpenDialog } from '../desktop-ui'
import type { OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import { hostHandle, typedHandle } from './typed-ipc'

const FOLDER_DIALOG: OpenDialogRequest = {
  title: 'Choose a folder for your notes',
  properties: ['openDirectory'],
}

/** Settings > Memory (#622): the notes page the Session Host serves, and the window's dialog. */
export function registerMemoryHandlers() {
  hostHandle('memory:list-notes')
  hostHandle('memory:manage-notes')
  hostHandle('memory:activity-counts')
  // A native dialog belongs to the window (ADR 0079); Settings saves the folder it returns.
  typedHandle('memory:select-folder', (event) =>
    Effect.gen(function* () {
      const owner = browserWindowFromWebContents(event.sender)
      const result = yield* Effect.promise(() => showOpenDialog(owner, FOLDER_DIALOG))
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }),
  )
}
