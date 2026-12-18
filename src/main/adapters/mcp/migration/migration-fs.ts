import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { danglingMcpFileLinkOf, mcpFileWriteTargetOf } from '../config/mcp-file-links'
import { readFileText } from '../../platform-file-access'
import { isMissingPath, isPlatformFailure } from '../../../platform/platform-file-errors'
import { runPlatformEffect } from '../../../platform/platform-services'

/** The file operations the migration needs; injectable for tests. */
export interface McpMigrationFs {
  /**
   * The file's text, or undefined when it does not exist. A file reached through a link whose
   * target is missing (an unmounted dotfiles checkout) is not missing: reading it fails.
   */
  readText(filePath: string): Promise<string | undefined>
  /**
   * Replace the file through a temporary file and rename, creating directories, but never through
   * a link whose target is missing, which would put a new file where the real one belongs.
   */
  writeTextAtomic(filePath: string, content: string): Promise<void>
  /** Create the file only if it does not exist. Returns false when it already existed. */
  createTextExclusive(filePath: string, content: string): Promise<boolean>
  /**
   * Whether the project folder is gone (deleted, or not cloned again yet). A link to a folder
   * that is not mounted is not gone, nor is a folder below such a link. Without it, every folder counts as there.
   */
  projectFolderGone?(projectPath: string): Promise<boolean>
}

/** MCP files can hold credentials: a file the migration creates is readable by the user only. */
const NEW_FILE_MODE = 0o600
const PRIVATE_DIRECTORY_MODE = 0o700
const PERMISSION_BITS = 0o777

/** Throws when the path, or one of its folders, is a link whose target does not resolve. */
async function danglingLinkRefusal(filePath: string, cause?: unknown) {
  const dangling = await runPlatformEffect(danglingMcpFileLinkOf(filePath))
  if (dangling) throw new Error(`${filePath}: ${dangling}`, { cause })
}

const writeTextAtomic = Effect.fnUntraced(function* (linkOrFile: string, content: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  // A symbolic link stays a link: the file it points to is replaced.
  const filePath = yield* mcpFileWriteTargetOf(linkOrFile)
  yield* fs.makeDirectory(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${globalThis.crypto.randomUUID()}.tmp`
  // The rewritten file keeps the mode it had; the rename would otherwise give it the default.
  const mode = yield* fs.stat(filePath).pipe(
    Effect.map((info) => info.mode & PERMISSION_BITS),
    Effect.orElseSucceed(() => NEW_FILE_MODE),
  )
  yield* fs.writeFileString(tempPath, content, { mode }).pipe(
    Effect.andThen(fs.chmod(tempPath, mode)),
    Effect.andThen(fs.rename(tempPath, filePath)),
    Effect.onError(() => Effect.ignore(fs.remove(tempPath, { force: true }))),
  )
})

const createTextExclusive = Effect.fnUntraced(function* (filePath: string, content: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  // Backups of project files are kept in the user's OpenWaggle data, private like the files.
  yield* fs.makeDirectory(path.dirname(filePath), { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  return yield* fs.writeFileString(filePath, content, { flag: 'wx', mode: NEW_FILE_MODE }).pipe(
    Effect.as(true),
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'AlreadyExists'),
      () => Effect.succeed(false),
    ),
  )
})

export const nodeMcpMigrationFs: McpMigrationFs = {
  async readText(filePath) {
    try {
      return await readFileText(filePath)
    } catch (error) {
      if (!isMissingPath(error)) throw error
      await danglingLinkRefusal(filePath, error)
      return undefined
    }
  },
  async writeTextAtomic(linkOrFile, content) {
    await danglingLinkRefusal(linkOrFile)
    await runPlatformEffect(writeTextAtomic(linkOrFile, content))
  },
  createTextExclusive(filePath, content) {
    return runPlatformEffect(createTextExclusive(filePath, content))
  },
  projectFolderGone(projectPath) {
    return runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.lstat(projectPath)).pipe(
        Effect.as(false),
        Effect.catch((error) =>
          isPlatformFailure(error, 'NotFound')
            ? // Below a folder link whose target is missing (an unmounted volume) it is not gone.
              Effect.map(danglingMcpFileLinkOf(projectPath), (dangling) => dangling === undefined)
            : Effect.succeed(false),
        ),
      ),
    )
  },
}
