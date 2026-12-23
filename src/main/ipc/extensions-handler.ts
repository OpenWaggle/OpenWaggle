import * as Effect from 'effect/Effect'
import { browserWindowFromWebContents, showOpenDialog } from '../desktop-ui'
import type { OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import { chooseExtensionFolder } from './extension-folder-dialog'
import { hostHandle, typedHandle } from './typed-ipc'

const INSTALL_SOURCE_DIALOGS = {
  zip: {
    title: 'Install an extension from a .zip',
    properties: ['openFile'],
    filters: [{ name: 'Zip archives', extensions: ['zip'] }],
  },
  folder: { title: 'Install an extension from a folder', properties: ['openDirectory'] },
} satisfies Record<'zip' | 'folder', OpenDialogRequest>

export function registerExtensionsHandlers() {
  hostHandle('extensions:list-packages')

  hostHandle('extensions:list-contributions')

  hostHandle('extensions:propose-package-write')

  hostHandle('extensions:apply-package-write')

  hostHandle('extensions:propose-package-remove')

  hostHandle('extensions:apply-package-remove')

  hostHandle('extensions:set-enabled')

  hostHandle('extensions:set-project-disabled')

  hostHandle('extensions:install')

  hostHandle('extensions:update')

  hostHandle('extensions:uninstall')

  hostHandle('extensions:list-installed')

  hostHandle('extensions:directory')

  // The install box's Zip… and Folder… buttons: the window's own dialog, then extensions:install.
  typedHandle('extensions:select-install-source', (event, kind) =>
    Effect.gen(function* () {
      const owner = browserWindowFromWebContents(event.sender)
      const request = kind === 'zip' ? INSTALL_SOURCE_DIALOGS.zip : INSTALL_SOURCE_DIALOGS.folder
      const result = yield* Effect.promise(() => showOpenDialog(owner, request))
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }),
  )

  // An extension frame's openWaggle.actions.chooseFolder, through its parent window.
  typedHandle('extensions:choose-folder', (event, request) =>
    Effect.promise(() =>
      chooseExtensionFolder(browserWindowFromWebContents(event.sender), request, showOpenDialog),
    ),
  )
}
