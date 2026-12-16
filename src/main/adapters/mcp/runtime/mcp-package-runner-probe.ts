/** How the package-runner probe is spawned (D1.2, review R5 P1-2). */
import { type ChildProcess, spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import path from 'node:path'
import { readEnvironmentValue } from '../../../environment-paths'
import { asarUnpackedPath } from '../../../utils/asar-unpacked-path'
import { windowsCommandLine } from './mcp-package-runner-launch'
import { MCP_PACKAGE_RUNNER_PROBE_FILE_NAME } from './mcp-package-runner-probe-job'

/**
 * The probe entry the main build emits beside the main bundle (mcp-package-runner-probe-entry.ts).
 * The user's Node runs it and cannot read inside app.asar, so it runs the copy electron-builder
 * unpacks (`asarUnpack`); unpackaged, the path is the file itself.
 */
export const PACKAGE_RUNNER_PROBE_SCRIPT = asarUnpackedPath(
  path.join(__dirname, MCP_PACKAGE_RUNNER_PROBE_FILE_NAME),
)

const PROBE_TIMEOUT_MS = 180_000
const PROBE_OUTPUT_BYTES = 1_000_000
/** How much of the runner's stderr a failure message keeps. */
const PROBE_STDERR_BYTES = 2_000
/** How many of the runner's last non-empty stderr lines the failure message names. */
const PROBE_STDERR_LINE_COUNT = 4
/** The line a Node error starts with: `Error: Cannot find module '…'`. */
const NODE_ERROR_LINE = /^(?:[A-Z]\w*)?Error(?: \[\w+\])?: /u
/** How long `taskkill` may take before only the probe's root process is killed. */
const TREE_KILL_TIMEOUT_MS = 1_000

export type PackageRunnerProbe = (input: {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
}) => Promise<string>

/** The extensions `cmd.exe` tries for a bare command when PATHEXT is not set. */
const DEFAULT_WINDOWS_PATH_EXTENSIONS = '.COM;.EXE;.BAT;.CMD'

function isFile(file: string) {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * The file a bare Windows command (`npx`) names on the probe's PATH, as cross-spawn resolves it
 * before handing it to `cmd.exe`, though only PATH is searched, not the working folder first as
 * `cmd.exe` does. A command with a folder, or one PATH does not hold, is unchanged.
 */
export function windowsCommandPath(
  command: string,
  env: Readonly<Record<string, string>>,
  fileExists: (file: string) => boolean = isFile,
) {
  if (/[\\/:]/u.test(command)) return command
  const pathExtensions = (readEnvironmentValue(env, 'PATHEXT') || DEFAULT_WINDOWS_PATH_EXTENSIONS)
    .split(';')
    .filter(Boolean)
  // As `cmd.exe` does: a name that ends in a PATHEXT extension is tried as written; any other
  // name, a dotted one (`python3.11`) too, gets each extension.
  const extension = path.win32.extname(command).toLowerCase()
  const extensions = pathExtensions.some((candidate) => candidate.toLowerCase() === extension)
    ? ['']
    : pathExtensions
  const directories = (readEnvironmentValue(env, 'PATH') ?? '')
    .split(';')
    .map((directory) => directory.replace(/^"(.*)"$/u, '$1'))
    .filter(Boolean)
  for (const directory of directories) {
    for (const extension of extensions) {
      const file = path.win32.join(directory, `${command}${extension}`)
      if (fileExists(file)) return file
    }
  }
  return command
}

/** How a probe is spawned: never through Node's `shell`, which leaves arguments unquoted. */
export function probeSpawnOf(
  input: Parameters<PackageRunnerProbe>[0],
  platform: NodeJS.Platform = process.platform,
  fileExists: (file: string) => boolean = isFile,
) {
  if (platform !== 'win32') {
    return { file: input.command, args: [...input.args], windowsVerbatimArguments: false }
  }
  // `npx.cmd` needs `cmd.exe` (Node refuses to spawn a `.cmd` without it), which gets one line
  // escaped for it. The runner is named by its full path: `cmd.exe` runs a batch file invoked as a
  // quoted bare name (`"npx"`) with `%~dp0` set to the working folder instead of the file's, so
  // `npx.cmd` looked for `node_modules\npm\bin\npx-cli.js` in the server's folder and every probe
  // failed with MODULE_NOT_FOUND (#585).
  return {
    file: readEnvironmentValue(input.env, 'ComSpec') ?? 'cmd.exe',
    args: [
      '/d',
      '/s',
      '/c',
      windowsCommandLine(windowsCommandPath(input.command, input.env, fileExists), input.args),
    ],
    windowsVerbatimArguments: true,
  }
}

function errorCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  return typeof error.code === 'string' ? error.code : null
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

/** Kills the process itself; one that already exited (ESRCH) or cannot be signalled is left. */
function killRoot(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  // `kill` reports failure through its result, not by throwing, for a process Node started.
  child.kill('SIGKILL')
}

/**
 * Stops the probe and everything it started: `npx`, its `node`, and an install it began. Killing
 * the root alone (what `execFile`'s timeout does) left the rest running for the Host's life
 * (review V1 P3-1). On POSIX the probe leads its own process group; on Windows `taskkill /T`
 * walks the tree from the root, so it runs only while the root still lives (its PID could be
 * reused after).
 */
function killProbeTree(child: ChildProcess, platform: NodeJS.Platform) {
  const pid = child.pid
  if (!pid) return
  if (platform !== 'win32') {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch (error) {
      if (errorCode(error) !== 'ESRCH') killRoot(child)
    }
    return
  }
  if (child.exitCode !== null || child.signalCode !== null) return
  const treeKill = spawn('taskkill.exe', ['/pid', String(pid), '/t', '/f'], {
    stdio: 'ignore',
    windowsHide: true,
  })
  const timeout = setTimeout(() => killRoot(treeKill), TREE_KILL_TIMEOUT_MS)
  timeout.unref?.()
  treeKill.once('error', () => {
    clearTimeout(timeout)
    killRoot(child)
  })
  treeKill.once('close', (code) => {
    clearTimeout(timeout)
    if (code !== 0) killRoot(child)
  })
  treeKill.unref()
}

/** A probe with its bound: tests pass a short one. */
export function createExecProbe(
  options: { readonly timeoutMs?: number; readonly platform?: NodeJS.Platform } = {},
) {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS
  const platform = options.platform ?? process.platform
  return ((input) =>
    new Promise((resolve, reject) => {
      const spawned = probeSpawnOf(input, platform)
      const child = spawn(spawned.file, spawned.args, {
        cwd: input.cwd,
        env: { ...input.env },
        // stderr is read, not ignored: its last lines name why a runner failed.
        stdio: ['ignore', 'pipe', 'pipe'],
        // Its own process group on POSIX, so a timeout stops the whole tree.
        detached: platform !== 'win32',
        windowsHide: true,
        windowsVerbatimArguments: spawned.windowsVerbatimArguments,
        shell: false,
      })
      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (error: Error | null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) {
          killProbeTree(child, platform)
          reject(error)
        } else resolve(stdout)
      }
      const timer = setTimeout(
        () =>
          finish(new Error(`The package runner probe timed out after ${String(timeoutMs)} ms.`)),
        timeoutMs,
      )
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk
        if (stdout.length > PROBE_OUTPUT_BYTES) {
          finish(new Error('The package runner probe printed more than it may.'))
        }
      })
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-PROBE_STDERR_BYTES)
      })
      child.once('error', (error) => finish(error))
      child.once('close', (code, signal) => {
        if (code === 0) {
          finish(null)
          return
        }
        const failure = `The package runner probe exited with ${signal ?? `code ${String(code)}`}.`
        const diagnosis = stderrTail(stderr)
        finish(new Error(diagnosis ? `${failure} ${diagnosis}` : failure))
      })
    })) satisfies PackageRunnerProbe
}

export const execProbe: PackageRunnerProbe = createExecProbe()
