import { match } from '@diegogbrisa/ts-match'
import { decodeUnknownOrThrow } from '@shared/schema'
import { memoryFolderPurposeSchema } from '@shared/schemas/memory-notes-page'
import type { MemoryFolderPurpose } from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import { readChosenMemoryFile } from '../application/memory/note-import-sources'
import { browserWindowFromWebContents, showOpenDialog } from '../desktop-ui'
import type { OpenDialogRequest } from '../ports/desktop-shell/dialogs'
import { platformPath } from '../platform/platform-services'
import { hostHandle, typedHandle } from './typed-ipc'

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

const COMB_PURPOSE: MemoryFolderPurpose = { kind: 'comb' }

const IMPORT_FILE_DIALOG: OpenDialogRequest = {
  title: 'Choose a Markdown file to import',
  buttonLabel: 'Review notes',
  filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
  properties: ['openFile'],
}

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
 * The vault itself, or a folder outside it, is refused with a reason Settings shows. Leaving is
 * read by path segment, so a folder named `..notes` is inside.
 */
function folderInVault(vault: string, chosen: string) {
  const path = platformPath()
  const relative = path.relative(path.resolve(vault), path.resolve(chosen))
  const leaves = relative === '..' || relative.startsWith(`..${path.sep}`)
  if (relative === '' || leaves || path.isAbsolute(relative)) {
    return Effect.fail(new Error('Choose a folder inside your vault.'))
  }
  return Effect.succeed(relative.split(path.sep).join('/'))
}

/**
 * Settings > Memory (#622): the notes page, the copy and the import the Session Host serves, and the
 * dialogs.
 */
export function registerMemoryHandlers() {
  hostHandle('memory:list-notes')
  hostHandle('memory:manage-notes')
  hostHandle('memory:activity-counts')
  hostHandle('memory:provider-notes-count')
  hostHandle('memory:copy-notes')
  hostHandle('memory:import-sources')
  hostHandle('memory:import-preview')
  hostHandle('memory:import-notes')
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
}
