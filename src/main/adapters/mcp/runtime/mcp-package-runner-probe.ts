/** How the package-runner probe is spawned (D1.2, review R5 P1-2). */
import { match } from '@diegogbrisa/ts-match'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as ChildProcess from 'effect/process/ChildProcess'
import { mcpPackageRunnerProbePath } from '../../process-entries/mcp-package-runner-probe-path'
import { readEnvironmentValue } from '../../../environment-paths'
import { platformPathFor, runPlatformEffect } from '../../../platform/platform-services'
import { asarUnpackedPath } from '../../../utils/asar-unpacked-path'
import { type BoundedCommandEnd, runBoundedCommand } from '../../bounded-command'
import { windowsCommandLine } from './mcp-package-runner-launch'
import { failureMessage } from '../../../platform/platform-file-errors'

/**
 * The probe entry the main build emits beside the main bundle (process-entries/mcp-package-runner-probe-entry.ts).
 * The user's Node runs it and cannot read inside app.asar, so it runs the copy electron-builder
 * unpacks (`asarUnpack`); unpackaged, the path is the file itself.
 */
export const PACKAGE_RUNNER_PROBE_SCRIPT = asarUnpackedPath(mcpPackageRunnerProbePath())

const PROBE_TIMEOUT_MS = 180_000
const PROBE_OUTPUT_BYTES = 1_000_000
/** How much of the runner's stderr a failure message keeps. */
const PROBE_STDERR_BYTES = 2_000
/** How many of the runner's last non-empty stderr lines the failure message names. */
const PROBE_STDERR_LINE_COUNT = 4
/** The line a Node error starts with: `Error: Cannot find module '…'`. */
const NODE_ERROR_LINE = /^(?:[A-Z]\w*)?Error(?: \[\w+\])?: /u

export type PackageRunnerProbe = (input: {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
}) => Promise<string>

/** The extensions `cmd.exe` tries for a bare command when PATHEXT is not set. */
const DEFAULT_WINDOWS_PATH_EXTENSIONS = '.COM;.EXE;.BAT;.CMD'

type FileExists = (file: string) => boolean | Promise<boolean>

function isFile(file: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.stat(file)).pipe(
      Effect.map((info) => info.type === 'File'),
      Effect.orElseSucceed(() => false),
    ),
  )
}

/**
 * The file a bare Windows command (`npx`) names on the probe's PATH, as cross-spawn resolves it
 * before handing it to `cmd.exe`, though only PATH is searched, not the working folder first as
 * `cmd.exe` does. A command with a folder, or one PATH does not hold, is unchanged.
 */
export async function windowsCommandPath(
  command: string,
  env: Readonly<Record<string, string>>,
  fileExists: FileExists = isFile,
) {
  const path = platformPathFor('win32')
  if (/[\\/:]/u.test(command)) return command
  const pathExtensions = (readEnvironmentValue(env, 'PATHEXT') || DEFAULT_WINDOWS_PATH_EXTENSIONS)
    .split(';')
    .filter(Boolean)
  // As `cmd.exe` does: a name that ends in a PATHEXT extension is tried as written; any other
  // name, a dotted one (`python3.11`) too, gets each extension.
  const extension = path.extname(command).toLowerCase()
  const extensions = pathExtensions.some((candidate) => candidate.toLowerCase() === extension)
    ? ['']
    : pathExtensions
  const directories = (readEnvironmentValue(env, 'PATH') ?? '')
    .split(';')
    .map((directory) => directory.replace(/^"(.*)"$/u, '$1'))
    .filter(Boolean)
  for (const directory of directories) {
    for (const extension of extensions) {
      const file = path.join(directory, `${command}${extension}`)
      if (await fileExists(file)) return file
    }
  }
  return command
}

/**
 * How a probe is spawned: the runner itself, or on Windows one `cmd.exe` line. Node's `shell`
 * joins a command's arguments unquoted, so on Windows the line is the whole command, escaped for
 * `cmd.exe` here, and `shell` names `cmd.exe` (`ComSpec`): Node runs `cmd.exe /d /s /c "<line>"`
 * with the line verbatim.
 */
export interface ProbeSpawn {
  readonly command: string
  readonly args: readonly string[]
  readonly shell?: string
}

export async function probeSpawnOf(
  input: Parameters<PackageRunnerProbe>[0],
  platform: NodeJS.Platform = process.platform,
  fileExists: FileExists = isFile,
) {
  if (platform !== 'win32') {
    const direct: ProbeSpawn = { command: input.command, args: [...input.args] }
    return direct
  }
  // `npx.cmd` needs `cmd.exe` (Node refuses to spawn a `.cmd` without it), which gets one line
  // escaped for it. The runner is named by its full path: `cmd.exe` runs a batch file invoked as a
  // quoted bare name (`"npx"`) with `%~dp0` set to the working folder instead of the file's, so
  // `npx.cmd` looked for `node_modules\npm\bin\npx-cli.js` in the server's folder and every probe
  // failed with MODULE_NOT_FOUND (#585).
  const runner = await windowsCommandPath(input.command, input.env, fileExists)
  const throughCmd: ProbeSpawn = {
    command: windowsCommandLine(runner, input.args),
    args: [],
    shell: readEnvironmentValue(input.env, 'ComSpec') ?? 'cmd.exe',
  }
  return throughCmd
}

/**
 * The runner's own diagnosis on one line, its last stderr lines. A bare "exited with code 1" sent
 * an expired `npx` resolution's real reason (npm refusing the root manifest's `pkg>dep` override
 * keys) to the Host log's waste bin; the runner had already printed it.
 */
function stderrTail(stderr: string) {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const tail = lines.slice(-PROBE_STDERR_LINE_COUNT)
  // Node's own error line comes before its stack and the error's properties, so the tail alone
  // said MODULE_NOT_FOUND without naming the module (#585).
  const error = lines.find((line) => NODE_ERROR_LINE.test(line))
  return (error === undefined || tail.includes(error) ? tail : [error, ...tail]).join(' | ')
}

/** Why a probe failed: for a runner that exited, with its own diagnosis from stderr. */
function probeFailure(end: BoundedCommandEnd, stderr: string, timeoutMs: number) {
  const exited = (how: string) => {
    const failure = `The package runner probe exited with ${how}.`
    const diagnosis = stderrTail(stderr)
    return new Error(diagnosis ? `${failure} ${diagnosis}` : failure)
  }
  return match(end)
    .with({ _tag: 'Exited' }, ({ code }) => exited(`code ${String(code)}`))
    .with({ _tag: 'Signaled' }, ({ signal }) => exited(signal))
    .with(
      { _tag: 'TimedOut' },
      () => new Error(`The package runner probe timed out after ${String(timeoutMs)} ms.`),
    )
    .with(
      { _tag: 'OutputExceeded' },
      () => new Error('The package runner probe printed more than it may.'),
    )
    .with({ _tag: 'Failed' }, ({ error }) => new Error(failureMessage(error), { cause: error }))
    .exhaustive()
}

/** A probe with its bound: tests pass a short one. */
export function createExecProbe(
  options: { readonly timeoutMs?: number; readonly platform?: NodeJS.Platform } = {},
) {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS
  const platform = options.platform ?? process.platform
  return (async (input) => {
    const spawned = await probeSpawnOf(input, platform)
    // The probe leads its own process group on POSIX, and `taskkill /T` walks its tree on
    // Windows: a probe stopped for its bound takes `npx`, its `node`, and an install it began
    // with it. Killing the root alone left the rest running for the Host's life (review V1 P3-1).
    const { stdout, stderr, end } = await runPlatformEffect(
      runBoundedCommand(
        ChildProcess.make(spawned.command, [...spawned.args], {
          cwd: input.cwd,
          env: { ...input.env },
          extendEnv: false,
          // stderr is read, not ignored: its last lines name why a runner failed.
          stdin: 'ignore',
          windowsHide: true,
          ...(spawned.shell === undefined ? {} : { shell: spawned.shell }),
        }),
        {
          timeoutMs,
          stdout: { limit: PROBE_OUTPUT_BYTES, past: 'stop' },
          stderr: { limit: PROBE_STDERR_BYTES, past: 'tail' },
        },
      ),
    )
    if (end._tag === 'Exited' && end.code === 0) return stdout
    throw probeFailure(end, stderr, timeoutMs)
  }) satisfies PackageRunnerProbe
}

export const execProbe: PackageRunnerProbe = createExecProbe()
