import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { isJsonRecord } from '../../../domain/mcp/config/mcp-server-config'
import { realPathAsStored } from '../../filesystem/real-path-as-stored'
import { fileText } from '../../platform-file-access'
import { runPlatformEffect } from '../../../platform/platform-services'

const OPENWAGGLE_DIRECTORY = '.openwaggle'
const MCP_FILE_NAME = 'mcp.json'

/** Whether `text` holds no servers and nothing else: `{}` or `{"mcpServers": {}}`. */
function holdsNothing(text: string) {
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isJsonRecord(parsed)) return false
    const { mcpServers, ...rest } = parsed
    if (Object.keys(rest).length > 0) return false
    return (
      mcpServers === undefined || (isJsonRecord(mcpServers) && Object.keys(mcpServers).length === 0)
    )
  } catch {
    return false
  }
}

/**
 * `filePath`'s real path in the letter case the volume stores, or the path itself where it does
 * not resolve: the global folder typed in another case is still the global folder.
 */
function realPathOrResolved(filePath: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    return yield* realPathAsStored(filePath).pipe(
      Effect.orElseSucceed(() => path.resolve(filePath)),
    )
  })
}

/** Whether `directory` is a plain `.openwaggle` folder of its parent, and not the global one. */
const isPlainDirectory = Effect.fnUntraced(function* (directory: string, homeDir: string) {
  const path = yield* Path.Path
  const [real, parent] = yield* Effect.all([
    realPathAsStored(directory),
    realPathAsStored(path.resolve(directory, '..')),
  ])
  if (real !== parent + path.sep + OPENWAGGLE_DIRECTORY) return false
  return real !== (yield* realPathOrResolved(path.join(homeDir, OPENWAGGLE_DIRECTORY)))
})

/**
 * Removes a project's `.openwaggle/mcp.json` that a change left with nothing in it, and its
 * `.openwaggle` folder when that is empty too: OpenWaggle created the file for an entry that is
 * gone, and left behind it would show as a new file in the checkout. Only OpenWaggle's project
 * file, and only a plain file: Pi's and shared files, the global file (also the project file of a
 * project that is the home folder), and a symlinked file are never removed. Never fails.
 */
const removeEmptyProjectFile = Effect.fnUntraced(function* (filePath: string, homeDir: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = path.dirname(filePath)
  if (path.basename(filePath) !== MCP_FILE_NAME) return
  if (path.basename(directory) !== OPENWAGGLE_DIRECTORY) return
  if (path.resolve(directory) === path.resolve(homeDir, OPENWAGGLE_DIRECTORY)) return
  // A symlinked folder may be the global one, or a dotfiles checkout: never removed through.
  if (!(yield* isPlainDirectory(directory, homeDir).pipe(Effect.orElseSucceed(() => false)))) {
    return
  }
  const removed = yield* Effect.gen(function* () {
    const info = yield* fs.lstat(filePath)
    if (info.type !== 'File' || !holdsNothing(yield* fileText(filePath))) return false
    yield* fs.remove(filePath)
    return true
  }).pipe(Effect.orElseSucceed(() => false))
  // A folder with something else in it stays.
  if (removed) yield* Effect.ignore(fs.remove(directory))
})

export function removeEmptyOpenWaggleProjectFile(filePath: string, homeDir: string) {
  return runPlatformEffect(removeEmptyProjectFile(filePath, homeDir))
}
