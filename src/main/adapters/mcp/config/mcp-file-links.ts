/**
 * MCP files reached through symbolic links, on the platform FileSystem (ADR 0089). MCP files are
 * often links into a dotfiles repository, which may not be mounted.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'

/**
 * The file a write to `filePath` must replace. Renaming a temporary file over a link would turn it
 * into a regular file, so writes go to the file the link points to (also when that file does not
 * exist yet), with the temporary file next to it.
 */
export const mcpFileWriteTargetOf = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const linked = fs.lstat(filePath).pipe(
    Effect.flatMap((info) =>
      info.type === 'SymbolicLink'
        ? Effect.map(fs.readLink(filePath), (target) =>
            path.resolve(path.dirname(filePath), target),
          )
        : Effect.succeed(filePath),
    ),
    Effect.orElseSucceed(() => filePath),
  )
  return yield* fs.realPath(filePath).pipe(Effect.catch(() => linked))
})

/**
 * Why a path that does not resolve is not simply missing: the file, or one of its folders, is a
 * symbolic link whose target does not exist (a dotfiles checkout not mounted). The nearest part
 * of the path that exists decides; a link there that resolves leaves the file missing below it.
 */
export const danglingMcpFileLinkOf = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  for (let current = filePath; ; current = path.dirname(current)) {
    const info = yield* fs.lstat(current).pipe(Effect.option)
    if (Option.isSome(info)) {
      if (info.value.type !== 'SymbolicLink') return undefined
      const resolves = yield* fs.stat(current).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      )
      if (resolves) return undefined
      return current === filePath
        ? 'links to a missing file'
        : `${current} links to a missing folder`
    }
    if (path.dirname(current) === current) return undefined
  }
})
