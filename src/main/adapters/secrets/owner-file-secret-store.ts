import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { failureCode } from '../../platform/platform-file-errors'
import { osPlatform } from '../platform/platform-info'

/** The folder of the Host state root that holds the secrets (ADR 0090). */
export const SECRETS_DIRECTORY_NAME = 'secrets'
const SECRET_FILE_EXTENSION = '.bin'
const TEMPORARY_FILE_SUFFIX = '.tmp'
const OWNER_DIRECTORY_MODE = 0o700
const OWNER_FILE_MODE = 0o600
const PERMISSION_BITS = 0o777
/**
 * What a file system without hard links answers a link with (some network, FAT and FUSE file
 * systems, or a folder that spans two devices).
 */
const NO_HARD_LINK_CODES: ReadonlySet<string> = new Set(['EPERM', 'ENOTSUP', 'EXDEV'])
/** A name with one of these could name a file outside the folder. */
const PATH_SEPARATORS = /[/\\\0]/u

export type SecretStoreOperation = 'secure' | 'read' | 'write' | 'remove' | 'list'

/** A secret store operation failed; `resource` names what it touched, never a value. */
export class SecretStoreError extends Data.TaggedError('SecretStoreError')<{
  readonly operation: SecretStoreOperation
  readonly resource: string
  readonly cause: unknown
}> {
  override get message() {
    return `Failed to ${this.operation} ${this.resource}.`
  }
}

/** A secret name that is empty or could leave the secrets folder. */
export class SecretStoreNameError extends Data.TaggedError('SecretStoreNameError')<{
  readonly name: string
}> {
  override get message() {
    return `Refused secret ${JSON.stringify(this.name)}: a secret name cannot be empty or contain a path separator.`
  }
}

/** `create` found the secret written already, by this process or another. */
export class SecretAlreadyExistsError extends Data.TaggedError('SecretAlreadyExistsError')<{
  readonly name: string
}> {
  override get message() {
    return `Secret ${JSON.stringify(this.name)} already exists.`
  }
}

export interface StoredSecret {
  readonly name: string
  /** When the secret file last changed, in epoch ms. */
  readonly updatedAt: number
}

export interface OwnerFileSecretStoreShape {
  readonly directory: string
  readonly get: (
    name: string,
  ) => Effect.Effect<Option.Option<Uint8Array>, SecretStoreError | SecretStoreNameError>
  /** Writes `value`, replacing any earlier one. */
  readonly set: (
    name: string,
    value: Uint8Array,
  ) => Effect.Effect<void, SecretStoreError | SecretStoreNameError>
  /** Writes `value` only when there is no secret of that name; a reader never sees half of it. */
  readonly create: (
    name: string,
    value: Uint8Array,
  ) => Effect.Effect<void, SecretStoreError | SecretStoreNameError | SecretAlreadyExistsError>
  readonly remove: (name: string) => Effect.Effect<void, SecretStoreError | SecretStoreNameError>
  /** The secrets whose name starts with `prefix`, without reading their values. */
  readonly list: (prefix: string) => Effect.Effect<readonly StoredSecret[], SecretStoreError>
}

export class OwnerFileSecretStore extends Context.Service<
  OwnerFileSecretStore,
  OwnerFileSecretStoreShape
>()('@openwaggle/OwnerFileSecretStore') {}

function isNotFound(error: PlatformError) {
  return error.reason._tag === 'NotFound'
}

const temporaryPath = (target: string) =>
  `${target}.${globalThis.crypto.randomUUID()}${TEMPORARY_FILE_SUFFIX}`

/**
 * Writes `value` to a new owner-only file and syncs it to disk before it is placed, so a crash
 * right after leaves the old secret or the new one, never an empty file under its name.
 */
const writeSynced = (
  fs: FileSystem.FileSystem,
  filePath: string,
  value: Uint8Array,
  flag: 'w' | 'wx',
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(filePath, { flag, mode: OWNER_FILE_MODE })
      yield* file.writeAll(value)
      yield* file.sync
    }),
  ).pipe(Effect.andThen(fs.chmod(filePath, OWNER_FILE_MODE)))

/** Whether a link failed because the file system has no hard links, not because the name is taken. */
const linksUnsupported = (error: PlatformError) => {
  const code = failureCode(error)
  return code !== undefined && NO_HARD_LINK_CODES.has(code)
}

/**
 * Creates `target` holding `value`, failing when it exists, where hard links are not supported: an
 * exclusive create of the name itself. A reader could see it before it is whole, so it is the
 * fallback only; one this call made and could not finish is removed.
 */
const createInPlace = (fs: FileSystem.FileSystem, target: string, value: Uint8Array) =>
  Effect.gen(function* () {
    let created = false
    yield* Effect.scoped(
      Effect.gen(function* () {
        const file = yield* fs.open(target, { flag: 'wx', mode: OWNER_FILE_MODE })
        created = true
        yield* file.writeAll(value)
        yield* file.sync
      }),
    ).pipe(
      Effect.andThen(fs.chmod(target, OWNER_FILE_MODE)),
      Effect.onError(() => (created ? fs.remove(target).pipe(Effect.ignore) : Effect.void)),
    )
  })

/**
 * Sets an existing `target` to `mode` when its permissions differ, as another process or a copy may
 * have left them; a missing one is left missing. Windows has no POSIX modes to tighten.
 */
const tightenMode = (fs: FileSystem.FileSystem, target: string, mode: number) =>
  Effect.suspend(() =>
    osPlatform() === 'win32'
      ? Effect.void
      : fs.stat(target).pipe(
          Effect.flatMap((info) =>
            (info.mode & PERMISSION_BITS) === mode ? Effect.void : fs.chmod(target, mode),
          ),
          Effect.catchIf(isNotFound, () => Effect.void),
        ),
  )

/**
 * Syncs `directory` after a file is renamed or linked into it, so the new name survives a crash
 * too. Windows cannot open a folder to sync it, and a file system that refuses to sync one still
 * has the file synced: either way the write stands.
 */
const syncDirectory = (fs: FileSystem.FileSystem, directory: string) =>
  Effect.suspend(() =>
    osPlatform() === 'win32'
      ? Effect.void
      : Effect.scoped(
          fs.open(directory, { flag: 'r' }).pipe(Effect.flatMap((folder) => folder.sync)),
        ).pipe(Effect.ignore),
  )

/** The secrets in `directory` whose name starts with `prefix`, without reading their values. */
const listSecrets = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  directory: string,
  prefix: string,
) =>
  Effect.gen(function* () {
    const entries = yield* fs
      .readDirectory(directory)
      .pipe(Effect.catchIf(isNotFound, () => Effect.succeed<readonly string[]>([])))
    const names = entries
      .filter((entry) => entry.endsWith(SECRET_FILE_EXTENSION) && entry.startsWith(prefix))
      .map((entry) => entry.slice(0, -SECRET_FILE_EXTENSION.length))
    const stored = yield* Effect.forEach(names, (name) =>
      fs.stat(path.join(directory, `${name}${SECRET_FILE_EXTENSION}`)).pipe(
        Effect.map((info) => [
          {
            name,
            updatedAt: Option.getOrElse(info.mtime, () => new Date(0)).getTime(),
          } satisfies StoredSecret,
        ]),
        // Removed between the listing and its stat: not a secret any more.
        Effect.catchIf(isNotFound, () => Effect.succeed<StoredSecret[]>([])),
      ),
    )
    return stored.flat().toSorted((left, right) => left.name.localeCompare(right.name))
  })

/**
 * The Session Host's secrets (ADR 0090): one owner-only file per secret in `<stateRoot>/secrets`,
 * the folder 0700 and each file 0600, on Effect's FileSystem, as T3 Code's `ServerSecretStore`
 * keeps its own. A write goes to a temporary file first, synced to disk, and is renamed into place
 * (`create` links it, so it fails rather than replace one another process created), then the
 * folder is synced (not on Windows), so a reader never sees half a secret and a crash never leaves
 * an empty one or loses the new name. A name cannot contain a path separator, so no name leaves
 * the folder. Files are plain: the account's file permissions protect them, as
 * `~/.pi/agent/auth.json` and `local-user.credential` already are.
 */
export const makeOwnerFileSecretStore = (stateRoot: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(stateRoot, SECRETS_DIRECTORY_NAME)

    const failWith = (operation: SecretStoreOperation, resource: string) => (cause: unknown) =>
      new SecretStoreError({ operation, resource, cause })

    /** Made once per write, so a folder removed while the Host runs comes back owner-only. */
    const secureDirectory = fs
      .makeDirectory(directory, { recursive: true })
      .pipe(
        Effect.andThen(tightenMode(fs, directory, OWNER_DIRECTORY_MODE)),
        Effect.mapError(failWith('secure', `secrets folder ${directory}`)),
      )

    /** Before a read: an existing folder and secret left open to others are made owner-only. */
    const secureExisting = (target: string, name: string) =>
      tightenMode(fs, directory, OWNER_DIRECTORY_MODE).pipe(
        Effect.mapError(failWith('secure', `secrets folder ${directory}`)),
        Effect.andThen(
          tightenMode(fs, target, OWNER_FILE_MODE).pipe(
            Effect.mapError(failWith('secure', `secret ${name}`)),
          ),
        ),
      )

    const secretPath = (name: string) =>
      Effect.succeed(name).pipe(
        Effect.filterOrFail(
          (candidate) => candidate.length > 0 && !PATH_SEPARATORS.test(candidate),
          () => new SecretStoreNameError({ name }),
        ),
        Effect.map((valid) => path.join(directory, `${valid}${SECRET_FILE_EXTENSION}`)),
      )

    const get: OwnerFileSecretStoreShape['get'] = (name) =>
      secretPath(name).pipe(
        Effect.tap((target) => secureExisting(target, name)),
        Effect.flatMap((target) =>
          fs.readFile(target).pipe(
            Effect.map((bytes) => Option.some(Uint8Array.from(bytes))),
            Effect.catchIf(isNotFound, () => Effect.succeed(Option.none<Uint8Array>())),
            Effect.mapError(failWith('read', `secret ${name}`)),
          ),
        ),
      )

    const set: OwnerFileSecretStoreShape['set'] = (name, value) =>
      secretPath(name).pipe(
        Effect.flatMap((target) => {
          const temporary = temporaryPath(target)
          return secureDirectory.pipe(
            Effect.andThen(
              Effect.gen(function* () {
                yield* writeSynced(fs, temporary, value, 'w')
                yield* fs.rename(temporary, target)
                yield* syncDirectory(fs, directory)
              }).pipe(
                // On a failure or an interruption alike: no temporary file stays behind.
                Effect.onError(() => fs.remove(temporary).pipe(Effect.ignore)),
                Effect.mapError(failWith('write', `secret ${name}`)),
              ),
            ),
          )
        }),
      )

    const create: OwnerFileSecretStoreShape['create'] = (name, value) =>
      secretPath(name).pipe(
        Effect.flatMap((target) => {
          const temporary = temporaryPath(target)
          const publish = Effect.gen(function* () {
            yield* writeSynced(fs, temporary, value, 'wx')
            // A link publishes the whole file under its name, or fails when the name is taken.
            yield* fs
              .link(temporary, target)
              .pipe(Effect.catchIf(linksUnsupported, () => createInPlace(fs, target, value)))
            yield* syncDirectory(fs, directory)
          }).pipe(
            Effect.ensuring(fs.remove(temporary).pipe(Effect.ignore)),
            Effect.mapError((cause) =>
              cause.reason._tag === 'AlreadyExists'
                ? new SecretAlreadyExistsError({ name })
                : new SecretStoreError({ operation: 'write', resource: `secret ${name}`, cause }),
            ),
          )
          return secureDirectory.pipe(Effect.andThen(publish))
        }),
      )

    const remove: OwnerFileSecretStoreShape['remove'] = (name) =>
      secretPath(name).pipe(
        Effect.flatMap((target) =>
          fs.remove(target).pipe(
            Effect.catchIf(isNotFound, () => Effect.void),
            Effect.mapError(failWith('remove', `secret ${name}`)),
          ),
        ),
      )

    const list: OwnerFileSecretStoreShape['list'] = (prefix) =>
      listSecrets(fs, path, directory, prefix).pipe(
        Effect.mapError(failWith('list', `secrets folder ${directory}`)),
      )

    const store: OwnerFileSecretStoreShape = { directory, get, set, create, remove, list }
    return store
  })
