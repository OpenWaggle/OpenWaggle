import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'
import { readLiveEnv } from '../../env'
import { appPaths } from '../../host-shell/app-paths'
import {
  currentUserInfo,
  homeDirectory,
  osPlatform,
  processCredentials,
} from '../platform/platform-info'
import { xdgBaseFolder } from '../platform/xdg-base-folder'
import type { CommandOutcome, ServerSystem } from './systemd-service'

const DEFAULT_EXEC_TIMEOUT_MS = 15_000
const EXECUTABLE_BIT_MASK = 0o111
const COMMAND_NOT_FOUND_EXIT_CODE = 127
const COMMAND_TIMEOUT_EXIT_CODE = 124
const MILLISECONDS_PER_SECOND = 1000

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function resolveUsername(liveUser: string | undefined) {
  try {
    const info = currentUserInfo()
    if (info.username) return info.username
  } catch {
    // Fall back to environment when /etc/passwd has no entry.
  }
  return liveUser ?? ''
}

function resolveCurrentStandaloneLauncher(path: Path.Path) {
  const appRoot = appPaths.appRoot()
  if (!appRoot) return undefined
  return path.join(path.dirname(appRoot), 'bin', 'openwaggle')
}

/**
 * The user bus environment `systemctl --user` needs when the CLI runs without a login session
 * (after `sudo -u`, or over a bare SSH command): `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS`
 * fall back to `/run/user/<uid>` and its `bus` socket when they exist. Returns only the missing
 * variables, or `undefined` when nothing needs adding.
 */
export function resolveLinuxUserBusEnv(input: {
  readonly platform: NodeJS.Platform
  readonly uid: number | undefined
  readonly env: Readonly<Record<string, string | undefined>>
  readonly exists: (filePath: string) => Effect.Effect<boolean>
}) {
  return Effect.gen(function* () {
    const { platform, uid, env, exists } = input
    if (platform !== 'linux' || uid === undefined) return undefined
    const existingRuntimeDir = env.XDG_RUNTIME_DIR
    const existingBus = env.DBUS_SESSION_BUS_ADDRESS
    if (existingRuntimeDir && existingBus) return undefined
    const runtimeDir = existingRuntimeDir || `/run/user/${String(uid)}`
    if (!(yield* exists(runtimeDir))) return undefined
    const extra: Record<string, string> = {}
    if (!existingRuntimeDir) extra.XDG_RUNTIME_DIR = runtimeDir
    if (!existingBus) {
      const busPath = `${runtimeDir}/bus`
      if (yield* exists(busPath)) extra.DBUS_SESSION_BUS_ADDRESS = `unix:path=${busPath}`
    }
    return Object.keys(extra).length > 0 ? extra : undefined
  })
}

/**
 * The XDG base folders the server CLI uses. A variable that is empty or not an absolute path
 * counts as unset (`xdgBaseFolder`), as in the Host shell and the Host service scripts, so the CLI
 * finds what desktop-host-service.sh wrote.
 */
export function resolveXdgFolders(
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
  join: (...parts: string[]) => string,
) {
  const folder = (value: string | undefined, ...fallback: string[]) =>
    xdgBaseFolder(value) ?? join(homeDir, ...fallback)
  return {
    xdgConfigHome: folder(env.XDG_CONFIG_HOME, '.config'),
    xdgDataHome: folder(env.XDG_DATA_HOME, '.local', 'share'),
    xdgCacheHome: folder(env.XDG_CACHE_HOME, '.cache'),
    xdgStateHome: folder(env.XDG_STATE_HOME, '.local', 'state'),
  }
}

/** Live Effect platform-service implementation of `ServerSystem` (ADR 0089, ADR 0095). */
export function makeServerSystem() {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner
    const liveEnv = readLiveEnv()
    const platform = osPlatform()
    const homeDir = liveEnv.HOME ?? homeDirectory()
    const { xdgConfigHome, xdgDataHome, xdgCacheHome, xdgStateHome } = resolveXdgFolders(
      liveEnv,
      homeDir,
      path.join,
    )
    const credentials = processCredentials()

    const exec: ServerSystem['exec'] = (command, args, options) => {
      const timeoutMs = options?.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS
      return Effect.gen(function* () {
        const busEnv =
          command === 'systemctl'
            ? yield* resolveLinuxUserBusEnv({
                platform,
                uid: credentials?.uid,
                env: readLiveEnv(),
                exists: (filePath) => fs.exists(filePath).pipe(Effect.orElseSucceed(() => false)),
              })
            : undefined
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(command, args, {
                stdin: 'ignore',
                ...(busEnv ? { env: busEnv, extendEnv: true } : {}),
              }),
            )
            const [stdout, stderr, exitCode] = yield* Effect.all(
              [
                handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
                handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
                handle.exitCode,
              ],
              { concurrency: 'unbounded' },
            )
            return { exitCode: Number(exitCode), stdout, stderr } satisfies CommandOutcome
          }),
        )
      }).pipe(
        Effect.timeoutOption(timeoutMs),
        Effect.map((option) =>
          option._tag === 'Some'
            ? option.value
            : ({
                exitCode: COMMAND_TIMEOUT_EXIT_CODE,
                stdout: '',
                stderr: `Command timed out after ${String(timeoutMs / MILLISECONDS_PER_SECOND)}s.`,
              } satisfies CommandOutcome),
        ),
        Effect.catch((error) =>
          Effect.succeed({
            exitCode: COMMAND_NOT_FOUND_EXIT_CODE,
            stdout: '',
            stderr: toError(error).message,
          } satisfies CommandOutcome),
        ),
      )
    }

    const system: ServerSystem = {
      platform,
      homeDir,
      xdgConfigHome,
      xdgDataHome,
      xdgCacheHome,
      xdgStateHome,
      userDataDir: appPaths.userData(),
      username: resolveUsername(liveEnv.USER),
      uid: credentials?.uid,
      envPath: liveEnv.PATH,
      currentStandaloneLauncher: resolveCurrentStandaloneLauncher(path),
      exists: (filePath) => fs.exists(filePath).pipe(Effect.orElseSucceed(() => false)),
      isExecutable: (filePath) =>
        fs.stat(filePath).pipe(
          Effect.map((info) => info.type === 'File' && (info.mode & EXECUTABLE_BIT_MASK) !== 0),
          Effect.orElseSucceed(() => false),
        ),
      readFile: (filePath) => fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => null)),
      realPath: (filePath) =>
        fs.realPath(filePath).pipe(
          Effect.map((real) => real),
          Effect.orElseSucceed(() => null),
        ),
      writeFile: (filePath, content, mode) =>
        Effect.gen(function* () {
          yield* fs.makeDirectory(path.dirname(filePath), { recursive: true })
          const tempPath = `${filePath}.tmp.${globalThis.crypto.randomUUID()}`
          yield* fs.writeFileString(tempPath, content, { mode })
          yield* fs.chmod(tempPath, mode)
          yield* fs.rename(tempPath, filePath)
        }).pipe(Effect.mapError(toError)),
      removePath: (filePath) =>
        fs.remove(filePath, { recursive: true, force: true }).pipe(Effect.mapError(toError)),
      exec,
      runInteractive: (command, args) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(command, args, {
                stdin: 'inherit',
                stdout: 'inherit',
                stderr: 'inherit',
              }),
            )
            return Number(yield* handle.exitCode)
          }),
        ).pipe(Effect.mapError(toError)),
      join: (...parts) => path.join(...parts),
    }
    return system
  })
}
