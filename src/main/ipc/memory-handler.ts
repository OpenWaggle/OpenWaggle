import { match } from '@diegogbrisa/ts-match'
import { decodeUnknownOrThrow } from '@shared/schema'
import { memoryFolderPurposeSchema } from '@shared/schemas/memory-notes-page'
import type { MemoryFolderPurpose } from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import { browserWindowFromWebContents, showOpenDialog } from '../desktop-ui'
import type { OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import { platformPath } from '../platform/platform-services'
import { hostHandle, typedHandle } from './typed-ipc'

const COMB_PURPOSE: MemoryFolderPurpose = { kind: 'comb' }

/** The dialog for each purpose. It offers no New Folder: a vault is chosen, never created. */
function folderDialog(purpose: MemoryFolderPurpose) {
  return match(purpose)
    .with({ kind: 'comb' }, () => {
      const request: OpenDialogRequest = {
        title: 'Choose a folder for your notes',
        properties: ['openDirectory'],
      }
      return request
    })
    .with({ kind: 'vault' }, () => {
      const request: OpenDialogRequest = {
        title: 'Choose your Obsidian vault',
        buttonLabel: 'Use this vault',
        properties: ['openDirectory'],
      }
      return request
    })
    .with({ kind: 'in-vault' }, ({ vault }) => {
      const request: OpenDialogRequest = {
        title: 'Choose a folder to leave out',
        buttonLabel: 'Leave out',
        defaultPath: vault,
        properties: ['openDirectory'],
      }
      return request
    })
    .exhaustive()
}

/**
 * A folder inside the vault, relative to it with `/` between names, as the vault settings keep it.
 * The vault itself, or a folder outside it, is refused with a reason Settings shows.
 */
function folderInVault(vault: string, chosen: string) {
  const path = platformPath()
  const relative = path.relative(path.resolve(vault), path.resolve(chosen))
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return Effect.fail(new Error('Choose a folder inside your vault.'))
  }
  return Effect.succeed(relative.split(path.sep).join('/'))
}

/** Settings > Memory (#622): the notes page and the copy the Session Host serves, and the dialog. */
export function registerMemoryHandlers() {
  hostHandle('memory:list-notes')
  hostHandle('memory:manage-notes')
  hostHandle('memory:activity-counts')
  hostHandle('memory:provider-notes-count')
  hostHandle('memory:copy-notes')
  // A native dialog belongs to the window (ADR 0079); Settings saves the folder it returns.
  typedHandle('memory:select-folder', (event, raw) =>
    Effect.gen(function* () {
      const purpose =
        raw === undefined ? COMB_PURPOSE : decodeUnknownOrThrow(memoryFolderPurposeSchema, raw)
      const owner = browserWindowFromWebContents(event.sender)
      const result = yield* Effect.promise(() => showOpenDialog(owner, folderDialog(purpose)))
      const chosen = result.canceled ? null : (result.filePaths[0] ?? null)
      if (chosen === null || purpose.kind !== 'in-vault') return chosen
      return yield* folderInVault(purpose.vault, chosen)
    }),
  )
}
