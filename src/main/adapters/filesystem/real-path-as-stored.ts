/**
 * A real path in the letter case the file system stores, as `realpathSync.native` gave it
 * (ADR 0083). Effect's `realPath` is Node's JavaScript realpath, which keeps the case it was given
 * on a case-insensitive volume (`~/desktop` stays `~/desktop`) and reads every folder of every
 * path again, one after the other. Outside Windows, which resolves natively, the path is walked
 * here instead, as that realpath walks it (lexically resolved first, then each name looked up and
 * each link followed), but on what `RealPathFolders` keeps: calls running at the same time look
 * each folder and name up once, and a later call checks the folders it went through, all at once,
 * instead of walking them again. On macOS, whose volumes are case-insensitive by default, each name
 * is spelled as its folder stores it; Linux's realpath(3) never changed the case.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as PlatformError from 'effect/PlatformError'
import { osPlatform } from '../platform/platform-info.ts'
import { inSystemWords, systemFailure } from '../../platform/file-system-in-system-words.ts'
import {
  type FolderChild,
  type FolderState,
  type RealPathFolders,
  realPathFolders,
} from './real-path-folders.ts'

/** As Linux's `MAXSYMLINKS`: more links than this in one path is a loop. */
const MAX_LINKS = 40

/** The child `name` of the real folder `folder` (whose path with it is `child`), or undefined. */
type Step = (folder: string, name: string, child: string) => Promise<FolderChild | undefined>

/**
 * A link loop, failed as Effect's Node file system fails Node's `ELOOP` (`BadResource`, the system
 * error as its cause), so a caller that tells a loop apart (`failureCode`) and a person reading
 * the message (`failureMessage`) see what Node's own realpath gave.
 */
function tooManyLinks(filePath: string) {
  return systemFailure({
    tag: 'BadResource',
    code: 'ELOOP',
    description: 'too many symbolic links encountered',
    method: 'realPath',
    syscall: 'realpath',
    path: filePath,
  })
}

/**
 * Walks `input` name by name from its root, as realpath does: an entry continues the real path, a
 * link starts the walk again at its target with the rest of the names, and nothing there fails
 * with the lookup's error. Undefined when `step` has no answer.
 */
async function walk(
  path: Path.Path,
  input: string,
  step: Step,
  linksLeft = MAX_LINKS,
): Promise<string | undefined> {
  const resolved = path.resolve(input)
  const { root } = path.parse(resolved)
  const names = resolved.slice(root.length).split(path.sep).filter(Boolean)
  let current = root
  for (const [index, name] of names.entries()) {
    const child = await step(current, name, path.join(current, name))
    if (child === undefined) return undefined
    if (child.kind === 'missing') throw child.error
    if (child.kind === 'entry') {
      current = path.join(current, child.stored)
      continue
    }
    if (linksLeft === 0) throw tooManyLinks(resolved)
    const target = path.resolve(current, child.target)
    return walk(path, path.join(target, ...names.slice(index + 1)), step, linksLeft - 1)
  }
  return current
}

type KeptAnswer = { readonly real: string } | { readonly error: unknown }

/**
 * The answer from kept folders alone, once every folder it went through is checked unchanged,
 * all at once; undefined when a folder or name is not kept, or one changed.
 */
async function keptAnswer(folders: RealPathFolders, path: Path.Path, input: string) {
  const relied = new Map<string, FolderState>()
  const step: Step = async (folder, name) => {
    const state = folders.trusted(folder)
    const child = state?.children.get(name)
    if (!state || !child) return undefined
    relied.set(folder, state)
    return child
  }
  let answer: KeptAnswer | undefined
  try {
    const real = await walk(path, input, step)
    answer = real === undefined ? undefined : { real }
  } catch (error) {
    answer = { error }
  }
  if (!answer) return undefined
  const checks = [...relied].map(([folder, state]) => folders.unchanged(folder, state))
  return (await Promise.all(checks)).includes(false) ? undefined : answer
}

async function resolveStored(
  folders: RealPathFolders,
  path: Path.Path,
  input: string,
  storedCase: boolean,
) {
  const kept = await keptAnswer(folders, path, input)
  if (kept && 'error' in kept) throw kept.error
  if (kept) return kept.real
  const real = await walk(path, input, async (folder, name, child) =>
    folders.child(folder, await folders.state(folder), name, child, storedCase),
  )
  return real ?? path.resolve(input)
}

/** The real path of `filePath`, each name in the letter case the file system stores. */
export const realPathAsStored = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const platform = osPlatform()
  if (platform === 'win32') return yield* fs.realPath(filePath)
  return yield* Effect.tryPromise({
    try: () => resolveStored(realPathFolders(fs), path, filePath, platform === 'darwin'),
    catch: (error) =>
      PlatformError.isPlatformError(error)
        ? error
        : inSystemWords(
            PlatformError.systemError({
              _tag: 'Unknown',
              module: 'FileSystem',
              method: 'realPath',
              pathOrDescriptor: filePath,
              cause: error,
            }),
          ),
  })
})
