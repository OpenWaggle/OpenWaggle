import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as Scope from 'effect/Scope'
import * as Stream from 'effect/Stream'
import { readEnvironmentVariables } from '../../env'
import { HOST_BROWSER_BROWSERS_FOLDER } from './host-browser-install-paths'
import type { HostBrowserSetupSystem } from './host-browser-setup'
import {
  currentHostBrowserProcess,
  hostBrowserSandboxDisabled,
} from './host-headless-browser-launch'

const CAPTURE_TIMEOUT = '5 seconds'
const BROWSER_FOLDER_PREFIX = 'chromium_headless_shell-'
const EXECUTABLE_FOLDER_PREFIX = 'chrome-headless-shell-'
const EXECUTABLE_NAME = 'chrome-headless-shell'

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/** The host `openwaggle browser setup` prepares: this machine, its files and its commands. */
export function makeHostBrowserSetupSystem(
  /** The Host browser folder (the Host browser directory port). */
  root: string,
  /** Writes the CLI's output. */
  write: (text: string) => Promise<void>,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner
    const scope = yield* Effect.scope
    const host = currentHostBrowserProcess()
    const browsers = path.join(root, HOST_BROWSER_BROWSERS_FOLDER)
    const print = (line: string) => Effect.promise(() => write(`${line}\n`))
    const listFolder = (folder: string) =>
      fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => new Array<string>()))

    const downloadedBrowsers = Effect.gen(function* () {
      const executables: string[] = []
      for (const browser of yield* listFolder(browsers)) {
        if (!browser.startsWith(BROWSER_FOLDER_PREFIX)) continue
        for (const folder of yield* listFolder(path.join(browsers, browser))) {
          if (!folder.startsWith(EXECUTABLE_FOLDER_PREFIX)) continue
          const executable = path.join(browsers, browser, folder, EXECUTABLE_NAME)
          if (yield* fs.exists(executable).pipe(Effect.orElseSucceed(() => false))) {
            executables.push(executable)
          }
        }
      }
      return executables
    })

    return {
      platform: host.platform,
      userId: host.userId,
      sudoUser: readEnvironmentVariables(['SUDO_USER']).SUDO_USER,
      sandboxDisabled: hostBrowserSandboxDisabled(host),
      browsersPath: browsers,
      exists: (file) => fs.exists(file).pipe(Effect.orElseSucceed(() => false)),
      readFile: (file) => fs.readFileString(file).pipe(Effect.orElseSucceed(() => null)),
      writeTemporaryFile: (content) =>
        Effect.gen(function* () {
          const file = yield* fs.makeTempFileScoped({ prefix: 'openwaggle-browser-setup-' })
          yield* fs.writeFileString(file, content)
          return file
        }).pipe(Scope.provide(scope), Effect.mapError(toError)),
      // The output goes through the CLI's own output: the Linux shim sends the process's stdout
      // to /dev/null. sudo asks for its password on the terminal itself.
      run: (command, args) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(command, args, { stdin: 'inherit' }),
            )
            yield* handle.all.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.runForEach((line) => print(line)),
            )
            return Number(yield* handle.exitCode)
          }),
        ).pipe(Effect.mapError(toError)),
      capture: (command, args) =>
        spawner
          .string(
            ChildProcess.make(command, args, {
              stdin: 'ignore',
              env: { LC_ALL: 'C' },
              extendEnv: true,
            }),
            { includeStderr: true },
          )
          .pipe(
            Effect.timeout(CAPTURE_TIMEOUT),
            Effect.orElseSucceed(() => ''),
          ),
      downloadedBrowsers,
      print,
    } satisfies HostBrowserSetupSystem
  })
}
