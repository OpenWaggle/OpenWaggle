import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import type { HostAppLifecycleShape } from '../../host-shell/app-lifecycle'

/** The archive electron-builder packs the app into; Electron runs as Node from inside it too. */
const PACKAGED_APP_ARCHIVE = 'app.asar'
/**
 * The marker the standalone Session Host for Linux servers ships at its install root (ADR 0095):
 * a release build, as the app archive is, with no archive around it.
 */
export const STANDALONE_BUILD_MARKER = 'standalone.json'

const PackageVersion = Schema.Struct({ version: Schema.String })
const decodePackageVersion = Schema.decodeUnknownEffect(Schema.fromJsonString(PackageVersion))

export class HostBuildIdentityError extends Data.TaggedError('HostBuildIdentityError')<{
  readonly packageJsonPath: string
  readonly cause: unknown
}> {
  override get message() {
    return `The Host could not read its version from ${this.packageJsonPath}.`
  }
}

/**
 * The switches a process was started with, as Electron's command line reads them: `--name` or
 * `--name=value`, up to a `--` that ends the switches.
 */
export function commandLineSwitches(argv: readonly string[]) {
  const end = argv.indexOf('--')
  const switches = (end === -1 ? argv : argv.slice(0, end)).filter((argument) =>
    argument.startsWith('--'),
  )
  const valueOf = (name: string) => {
    for (const argument of switches) {
      if (argument === `--${name}`) return ''
      const prefix = `--${name}=`
      if (argument.startsWith(prefix)) return argument.slice(prefix.length)
    }
    return undefined
  }
  const commandLine: HostAppLifecycleShape['commandLine'] = {
    hasSwitch: (name) => valueOf(name) !== undefined,
    getSwitchValue: (name) => valueOf(name) ?? '',
  }
  return commandLine
}

/**
 * The Host's build identity outside Electron: the version of the `package.json` at the install
 * root, the same file `app.getVersion()` reads, and whether it is a release build: the packaged
 * app archive, or a standalone install, which marks its root with `standalone.json` (ADR 0095).
 */
export const makeNodeBuildIdentity = (input: {
  readonly appRoot: string
  readonly argv: readonly string[]
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const packageJsonPath = path.join(input.appRoot, 'package.json')
    const { version } = yield* fs.readFileString(packageJsonPath).pipe(
      Effect.flatMap(decodePackageVersion),
      Effect.mapError((cause) => new HostBuildIdentityError({ packageJsonPath, cause })),
    )
    const isPackaged =
      path.basename(input.appRoot) === PACKAGED_APP_ARCHIVE ||
      (yield* fs
        .exists(path.join(input.appRoot, STANDALONE_BUILD_MARKER))
        .pipe(Effect.orElseSucceed(() => false)))
    const identity: HostAppLifecycleShape = {
      version: () => version,
      isPackaged: () => isPackaged,
      commandLine: commandLineSwitches(input.argv),
    }
    return identity
  })
