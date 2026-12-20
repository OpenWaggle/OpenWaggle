import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { openInExternalEditor, showItemInFolder } from '../desktop-ui'
import { runPlatformEffect } from '../platform/platform-services'
import { WorkspaceFileDesktopActions } from '../ports/workspace-file-desktop-actions'
import {
  resolveExistingWorkspaceEntry,
  resolveExistingWorkspaceFile,
  workspaceFileError,
} from './workspace-file-paths'

function absoluteFilePath(candidate: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (!path.isAbsolute(candidate)) {
      return yield* Effect.fail(new Error('File path must be absolute.'))
    }
    const filePath = yield* fs.realPath(candidate)
    const stats = yield* fs.stat(filePath)
    if (stats.type !== 'File') return yield* Effect.fail(new Error('Path must resolve to a file.'))
    return filePath
  })
}

/** The window's own workspace file actions, done with its desktop UI (`desktop-ui.ts`). */
export const DesktopWorkspaceFileActionsLive = Layer.succeed(
  WorkspaceFileDesktopActions,
  WorkspaceFileDesktopActions.of({
    openFile: (input) =>
      Effect.tryPromise({
        try: async () => {
          const filePath = (await resolveExistingWorkspaceFile(input)).realFilePath
          await openInExternalEditor({
            editor: input.editor,
            filePath,
            ...(input.line === undefined ? {} : { line: input.line }),
            ...(input.column === undefined ? {} : { column: input.column }),
          })
        },
        catch: (cause) => workspaceFileError('open-file', cause),
      }),
    openAbsoluteFile: (input) =>
      Effect.tryPromise({
        try: async () => {
          const filePath = await runPlatformEffect(absoluteFilePath(input.path))
          await openInExternalEditor({
            editor: input.editor,
            filePath,
            ...(input.line === undefined ? {} : { line: input.line }),
            ...(input.column === undefined ? {} : { column: input.column }),
          })
        },
        catch: (cause) => workspaceFileError('open-absolute-file', cause),
      }),
    revealEntry: (input) =>
      Effect.tryPromise({
        try: async () => showItemInFolder((await resolveExistingWorkspaceEntry(input)).realPath),
        catch: (cause) => workspaceFileError('reveal-entry', cause),
      }),
  }),
)
