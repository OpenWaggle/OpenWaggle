import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import type { HostOsShellShape } from '../../host-shell/os-shell'

const MAX_NAME_ATTEMPTS = 1_000
const TRASH_INFO_EXTENSION = '.trashinfo'
const HOST_TRASH_DIRECTORY_NAME = 'trash'
const OWNER_DIRECTORY_MODE = 0o700
const PAD_WIDTH = 2

export interface HostTrashInput {
  readonly platform: NodeJS.Platform
  readonly homeDirectory: string
  readonly xdgDataHome?: string
  /** The Host state root; Windows keeps trashed items in its `trash` folder. */
  readonly stateRoot: string
  readonly now?: () => Date
}

function pad(value: number) {
  return String(value).padStart(PAD_WIDTH, '0')
}

/** The freedesktop `DeletionDate`: local time, `YYYY-MM-DDThh:mm:ss`. */
export function trashInfoDeletionDate(date: Date) {
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** The freedesktop `Path`: the absolute path, each segment percent-encoded. */
export function trashInfoPath(absolutePath: string) {
  return absolutePath.split('/').map(encodeURIComponent).join('/')
}

function candidateName(baseName: string, attempt: number) {
  return attempt === 0 ? baseName : `${baseName}.${String(attempt + 1)}`
}

export class HostTrashNameError extends Data.TaggedError('HostTrashNameError')<{
  readonly baseName: string
}> {
  override get message() {
    return `The trash has no free name for ${this.baseName}.`
  }
}

/** A rename refused because the trash is on another file system (`EXDEV`). */
function isCrossDevice(error: PlatformError) {
  const { cause } = error.reason
  return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'EXDEV'
}

function isAlreadyExists(error: PlatformError) {
  return error.reason._tag === 'AlreadyExists'
}

/**
 * Moves into the trash the way the desktop does, outside Electron (ADR 0084): the freedesktop home
 * trash on Linux (`$XDG_DATA_HOME/Trash`, with its `.trashinfo`, so file managers can restore it),
 * `~/.Trash` on macOS, and the Host state root's `trash` folder on Windows, where the Recycle Bin
 * needs the shell. A move across file systems copies, then removes the original.
 */
export const makeNodeHostTrash = (input: HostTrashInput) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const now = input.now ?? (() => new Date())

    const moveAcross = (from: string, to: string) =>
      fs
        .rename(from, to)
        .pipe(
          Effect.catchIf(isCrossDevice, () =>
            fs
              .copy(from, to, { preserveTimestamps: true })
              .pipe(Effect.andThen(fs.remove(from, { recursive: true }))),
          ),
        )

    /** The first name `reserve` accepts: `name`, then `name.2`, `name.3` and so on. */
    const reserveName = (
      baseName: string,
      reserve: (name: string) => Effect.Effect<boolean, PlatformError>,
    ) =>
      Effect.gen(function* () {
        for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt += 1) {
          const name = candidateName(baseName, attempt)
          if (yield* reserve(name)) return name
        }
        return yield* Effect.fail(new HostTrashNameError({ baseName }))
      })

    const freedesktopTrash = (absolutePath: string) =>
      Effect.gen(function* () {
        const trashRoot = path.join(
          input.xdgDataHome ?? path.join(input.homeDirectory, '.local', 'share'),
          'Trash',
        )
        const filesDirectory = path.join(trashRoot, 'files')
        const infoDirectory = path.join(trashRoot, 'info')
        const infoPath = (name: string) =>
          path.join(infoDirectory, `${name}${TRASH_INFO_EXTENSION}`)
        yield* fs.makeDirectory(filesDirectory, { recursive: true, mode: OWNER_DIRECTORY_MODE })
        yield* fs.makeDirectory(infoDirectory, { recursive: true, mode: OWNER_DIRECTORY_MODE })
        const info = `[Trash Info]\nPath=${trashInfoPath(absolutePath)}\nDeletionDate=${trashInfoDeletionDate(now())}\n`
        // The spec's reservation: the info file is created exclusively before the item moves.
        const name = yield* reserveName(path.basename(absolutePath), (candidate) =>
          fs.writeFileString(infoPath(candidate), info, { flag: 'wx' }).pipe(
            Effect.andThen(fs.exists(path.join(filesDirectory, candidate))),
            Effect.flatMap((taken) =>
              taken ? fs.remove(infoPath(candidate)).pipe(Effect.as(false)) : Effect.succeed(true),
            ),
            Effect.catchIf(isAlreadyExists, () => Effect.succeed(false)),
          ),
        )
        yield* moveAcross(absolutePath, path.join(filesDirectory, name)).pipe(
          Effect.tapError(() => fs.remove(infoPath(name)).pipe(Effect.ignore)),
        )
      })

    /** A trash with no index of its own: the item moves in under the first free name. */
    const folderTrash = (directory: string, absolutePath: string) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(directory, { recursive: true, mode: OWNER_DIRECTORY_MODE })
        const name = yield* reserveName(path.basename(absolutePath), (candidate) =>
          fs.exists(path.join(directory, candidate)).pipe(Effect.map((taken) => !taken)),
        )
        yield* moveAcross(absolutePath, path.join(directory, name))
      })

    const trashItem = (targetPath: string) => {
      const absolutePath = path.resolve(targetPath)
      if (input.platform === 'darwin') {
        return folderTrash(path.join(input.homeDirectory, '.Trash'), absolutePath)
      }
      if (input.platform === 'win32') {
        return folderTrash(path.join(input.stateRoot, HOST_TRASH_DIRECTORY_NAME), absolutePath)
      }
      return freedesktopTrash(absolutePath)
    }
    return trashItem
  })

/** The Host shell's trash slot over `makeNodeHostTrash`, run with the services it was made with. */
export const makeNodeHostOsShell = (input: HostTrashInput) =>
  Effect.gen(function* () {
    const trashItem = yield* makeNodeHostTrash(input)
    const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
    const shell: HostOsShellShape = {
      trashItem: (targetPath) =>
        Effect.runPromise(trashItem(targetPath).pipe(Effect.provide(services))),
    }
    return shell
  })
