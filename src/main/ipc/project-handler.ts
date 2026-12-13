import * as Effect from 'effect/Effect'
import { GuiSessionCommandNotAttachedError } from '../application/gui-session-command'
import { invokeConfiguredHostUi } from '../application/gui-session-command-router'
import { browserWindowFromWebContents, showMessageBox, showOpenDialog } from '../desktop-ui'
import { takeOpenProjectRequest } from '../open-project-requests'
import type { OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import { takeOpenSessionLinkRequest } from '../session-link-requests'
import { hostHandle, relayingHandle, typedHandle } from './typed-ipc'

function createProjectFolderDialogOptions() {
  return {
    properties: ['openDirectory'],
    title: 'Select Project Folder',
  } satisfies OpenDialogRequest
}

export function registerProjectHandlers() {
  relayingHandle('project:select-folder', (event) =>
    Effect.gen(function* () {
      const ownerWindow = browserWindowFromWebContents(event.sender)
      const dialogOptions = createProjectFolderDialogOptions()
      const result = yield* Effect.promise(() => showOpenDialog(ownerWindow, dialogOptions))

      if (result.canceled || result.filePaths.length === 0) {
        return null
      }

      const pickedPath = result.filePaths[0] ?? null
      if (!pickedPath) return null
      // The Session Host resolves the canonical path on its own disk, so later project-model reads,
      // writes and removals all key the same identity even for a folder picked through a symlink.
      const canonical = yield* Effect.promise(() =>
        invokeConfiguredHostUi('project:canonicalize-path', [pickedPath]),
      )
      if (!canonical.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
      if (typeof canonical.result !== 'string') {
        return yield* Effect.fail(new Error('Session Host returned an invalid project path.'))
      }
      return canonical.result
    }),
  )

  typedHandle('project:take-open-request', () => Effect.sync(takeOpenProjectRequest))
  typedHandle('app:take-open-session-link-request', () => Effect.sync(takeOpenSessionLinkRequest))

  hostHandle('project-config:get-preferences')

  hostHandle('project-config:set-preferences')

  hostHandle('project-config:remove-project-model')

  hostHandle('authorization-grants:list')

  hostHandle('authorization-grants:grant')

  hostHandle('authorization-grants:revoke')

  // On the window that asked: on macOS a sheet, which leaves the main process running, where a
  // confirm with no window runs a modal loop that holds it until answered, and the Session
  // Host's desktop lease lapses meanwhile. On Windows and Linux it is modal to that window only.
  typedHandle('dialog:confirm', (event, message: string, detail?: string) =>
    Effect.gen(function* () {
      const ownerWindow = browserWindowFromWebContents(event.sender)
      const result = yield* Effect.promise(() =>
        showMessageBox(ownerWindow, {
          type: 'warning',
          buttons: ['Cancel', 'Confirm'],
          defaultId: 0,
          cancelId: 0,
          message,
          ...(detail === undefined ? {} : { detail }),
        }),
      )
      return result.response === 1
    }),
  )
}
