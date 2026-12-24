import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'
import { PROXY_VARIABLES } from './host-proxy-environment'
import { createLogger } from './logger'
import { platformPath, runPlatformEffect } from './platform/platform-services'

export type ShellEnvironmentPatch = Record<string, string>

/** `*-full` probes read the whole environment for MCP `${NAME}` values (`mcp-shell-environment.ts`). */
export type ShellEnvironmentProbe =
  | 'launchctl-path'
  | 'login-shell'
  | 'login-shell-full'
  | 'powershell-no-profile'
  | 'powershell-profile'
  | 'powershell-full'

export interface ShellEnvironmentCommand {
  readonly probe: ShellEnvironmentProbe
  readonly command: string
  readonly args: readonly string[]
  readonly timeoutMs: number
  /**
   * The environment the probe starts with. Without it the probe inherits this process's, which a
   * cached result may already have changed; a login shell keeps the PATH it inherits, so a
   * refresh would echo every cached entry back and the cache would never forget one.
   */
  readonly env?: Readonly<Record<string, string | undefined>>
}

export type ShellEnvironmentCommandRunner = (input: ShellEnvironmentCommand) => Promise<string>

export const LOGIN_SHELL_ENV_NAMES = [
  'PATH',
  'DBUS_SESSION_BUS_ADDRESS',
  'DISPLAY',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'SSH_AUTH_SOCK',
  'HOMEBREW_PREFIX',
  'HOMEBREW_CELLAR',
  'HOMEBREW_REPOSITORY',
  'XDG_CONFIG_HOME',
  'XDG_CURRENT_DESKTOP',
  'XDG_DATA_HOME',
  'XDG_RUNTIME_DIR',
  'XDG_SESSION_DESKTOP',
  'XDG_SESSION_TYPE',
  'WAYLAND_DISPLAY',
  // An app started from the Dock sees no proxy a shell profile exports (ADR 0107).
  ...PROXY_VARIABLES,
] as const

const WINDOWS_PROFILE_ENV_NAMES = ['PATH', 'FNM_DIR', 'FNM_MULTISHELL_PATH'] as const
const WINDOWS_SHELL_CANDIDATES = ['pwsh.exe', 'powershell.exe'] as const
const LOGIN_SHELL_TIMEOUT_MS = 5_000
const LAUNCHCTL_TIMEOUT_MS = 2_000
const MAX_CAPTURE_BYTES = 1024 * 1024
const logger = createLogger('desktop-shell-environment')

function startMarker(name: string) {
  return `__OPENWAGGLE_ENV_${name}_START__`
}

function endMarker(name: string) {
  return `__OPENWAGGLE_ENV_${name}_END__`
}

function capturePosixEnvironmentCommand(names: readonly string[], shell: string) {
  // Keep the login-shell command short. Some macOS shell launch environments
  // terminate long -c arguments before startup files or the command can run.
  const fish = platformPath().basename(shell) === 'fish'
  return [
    `for openwaggle_env_name in ${names.join(' ')}`,
    ...(fish ? [] : ['do']),
    `printf '__OPENWAGGLE_ENV_%s_START__\\n' "$openwaggle_env_name"`,
    'printenv "$openwaggle_env_name" || true',
    `printf '__OPENWAGGLE_ENV_%s_END__\\n' "$openwaggle_env_name"`,
    fish ? 'end' : 'done',
  ].join('\n')
}

function captureWindowsEnvironmentCommand(names: readonly string[]) {
  return [
    "$ErrorActionPreference = 'Stop'",
    ...names.flatMap((name) => [
      `Write-Output '${startMarker(name)}'`,
      `$value = [Environment]::GetEnvironmentVariable('${name}')`,
      'if ($null -ne $value -and $value.Length -gt 0) { Write-Output $value }',
      `Write-Output '${endMarker(name)}'`,
    ]),
  ].join('; ')
}

export function extractShellEnvironment(output: string, names: readonly string[]) {
  const environment: ShellEnvironmentPatch = {}
  for (const name of names) {
    const marker = startMarker(name)
    const start = output.indexOf(marker)
    if (start === -1) continue
    const valueStart = start + marker.length
    const end = output.indexOf(endMarker(name), valueStart)
    if (end === -1) continue
    const value = output
      .slice(valueStart, end)
      .replace(/^\r?\n/u, '')
      .replace(/\r?\n$/u, '')
    if (value.length > 0) environment[name] = value
  }
  return environment
}

/** Why a probe gave no output; logged, never shown. */
class ProbeFailed extends Data.TaggedError('ProbeFailed')<{ readonly reason: string }> {}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** The probe's stdout, failing once it passes the capture bound. */
function boundedOutput(stdout: Stream.Stream<Uint8Array, unknown>) {
  const decoder = new TextDecoder()
  return Stream.runFoldEffect(
    stdout,
    () => ({ text: '', bytes: 0 }),
    (captured, chunk) => {
      const bytes = captured.bytes + chunk.byteLength
      if (bytes > MAX_CAPTURE_BYTES) return Effect.fail(new ProbeFailed({ reason: 'output-limit' }))
      return Effect.succeed({
        text: captured.text + decoder.decode(chunk, { stream: true }),
        bytes,
      })
    },
  ).pipe(Effect.map((captured) => captured.text + decoder.decode()))
}

function probeOutput(input: ShellEnvironmentCommand) {
  return Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner
      // On POSIX the probe leads its own process group (the spawner's default). As before ADR
      // 0089, only a probe that misses its deadline or writes past the bound has its group (its
      // tree on Windows, through taskkill) killed: a descendant holding stdout dies with it. A
      // probe that exits keeps what it started, such as an agent an rc file starts in the
      // background. The spawner kills the group of a referenced child when its scope closes, or
      // at a non-zero exit, so the child is unreferenced and referenced again only to be killed.
      const handle = yield* spawner.spawn(
        ChildProcess.make(input.command, [...input.args], {
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'ignore',
          windowsHide: true,
          killSignal: 'SIGKILL',
          ...(input.env ? { env: { ...input.env } } : {}),
        }),
      )
      const reference = yield* handle.unref
      let exited = false
      yield* Effect.addFinalizer(() => (exited ? Effect.void : Effect.ignore(reference)))
      const output = yield* boundedOutput(handle.stdout)
      const status = yield* handle.exitStatus
      exited = true
      if (status._tag === 'Exited' && status.code === 0) return output
      const reason = status._tag === 'Exited' ? `exit-${status.code}` : 'exit-signal'
      return yield* Effect.fail(new ProbeFailed({ reason }))
    }),
  ).pipe(
    Effect.timeoutOrElse({
      duration: input.timeoutMs,
      orElse: () => Effect.fail(new ProbeFailed({ reason: 'timeout' })),
    }),
  )
}

/**
 * Runs one probe and settles with its stdout, or empty (logged) when it fails, exits non-zero,
 * writes more than the capture bound or outlives its deadline.
 */
export function runBoundedShellEnvironmentCommand(input: ShellEnvironmentCommand) {
  return runPlatformEffect(
    probeOutput(input).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn('Desktop shell environment probe failed', {
            probe: input.probe,
            executable: platformPath().basename(input.command),
            reason: error instanceof ProbeFailed ? error.reason : errorMessage(error),
          })
          return ''
        }),
      ),
    ),
  )
}

async function safeRun(runner: ShellEnvironmentCommandRunner, input: ShellEnvironmentCommand) {
  try {
    return await runner(input)
  } catch (error) {
    logger.warn('Desktop shell environment probe rejected', {
      probe: input.probe,
      executable: platformPath().basename(input.command),
      error: error instanceof Error ? error.message : String(error),
    })
    return ''
  }
}

export async function readLoginShellEnvironment(
  shell: string,
  runner: ShellEnvironmentCommandRunner,
  env?: Readonly<Record<string, string | undefined>>,
) {
  const output = await safeRun(runner, {
    probe: 'login-shell',
    command: shell,
    args: ['-ilc', capturePosixEnvironmentCommand(LOGIN_SHELL_ENV_NAMES, shell)],
    timeoutMs: LOGIN_SHELL_TIMEOUT_MS,
    ...(env ? { env } : {}),
  })
  return extractShellEnvironment(output, LOGIN_SHELL_ENV_NAMES)
}

export async function readLaunchctlPath(runner: ShellEnvironmentCommandRunner) {
  const output = await safeRun(runner, {
    probe: 'launchctl-path',
    command: '/bin/launchctl',
    args: ['getenv', 'PATH'],
    timeoutMs: LAUNCHCTL_TIMEOUT_MS,
  })
  return output.trim() || undefined
}

export async function readWindowsShellEnvironment(
  runner: ShellEnvironmentCommandRunner,
  loadProfile: boolean,
) {
  const args = [
    '-NoLogo',
    ...(loadProfile ? [] : ['-NoProfile']),
    '-NonInteractive',
    '-Command',
    captureWindowsEnvironmentCommand(loadProfile ? WINDOWS_PROFILE_ENV_NAMES : ['PATH']),
  ]
  for (const command of WINDOWS_SHELL_CANDIDATES) {
    const output = await safeRun(runner, {
      probe: loadProfile ? 'powershell-profile' : 'powershell-no-profile',
      command,
      args,
      timeoutMs: LOGIN_SHELL_TIMEOUT_MS,
    })
    const environment = extractShellEnvironment(
      output,
      loadProfile ? WINDOWS_PROFILE_ENV_NAMES : ['PATH'],
    )
    if (Object.keys(environment).length > 0) return environment
  }
  return {}
}
