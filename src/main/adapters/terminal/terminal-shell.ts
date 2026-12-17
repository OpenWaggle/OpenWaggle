import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { platformPath, platformPathFor, runPlatformEffect } from '../../platform/platform-services'
import { currentUserInfo, osPlatform } from '../platform/platform-info'
import { isPlatformFailure } from '../../platform/platform-file-errors'

export interface TerminalShellCandidate {
  readonly command: string
  readonly args: readonly string[]
  readonly label: string
}

export interface TerminalShellResolutionOptions {
  readonly environment: Readonly<Record<string, string>>
  readonly platform?: NodeJS.Platform
  /** `null` deliberately omits the account shell; `undefined` reads it from the OS. */
  readonly accountShell?: string | null
}

/**
 * Shell resolution with a fresh fallback chain (ADR 0030): the current SHELL,
 * the OS account shell, then platform defaults. Known shells get explicit
 * login and interactive flags; unknown shells get no speculative arguments.
 */
export function posixShellCandidates(
  environment: Readonly<Record<string, string>>,
  options: Pick<TerminalShellResolutionOptions, 'accountShell' | 'platform'> = {},
) {
  const platform = options.platform ?? osPlatform()
  const accountShell =
    options.accountShell === undefined ? readAccountShell() : (options.accountShell ?? undefined)
  const defaults =
    platform === 'darwin'
      ? ['/bin/zsh', '/bin/bash', '/bin/sh', 'zsh', 'bash', 'sh']
      : ['/bin/bash', '/bin/zsh', '/bin/sh', 'bash', 'zsh', 'sh']
  return uniqueCandidates(
    [readEnvironmentValue(environment, 'SHELL'), accountShell, ...defaults],
    platform,
  )
}

export function windowsShellCandidates(environment: Readonly<Record<string, string>>) {
  const path = platformPathFor('win32')
  const programFiles = [
    readEnvironmentValue(environment, 'ProgramW6432'),
    readEnvironmentValue(environment, 'ProgramFiles'),
    'C:\\Program Files',
  ]
  const systemRoot =
    readEnvironmentValue(environment, 'SystemRoot') ??
    readEnvironmentValue(environment, 'windir') ??
    'C:\\Windows'
  const commandProcessor = readEnvironmentValue(environment, 'ComSpec')
  const candidates = [
    'pwsh.exe',
    ...programFiles.map((root) =>
      root === undefined ? undefined : path.join(root, 'PowerShell', '7', 'pwsh.exe'),
    ),
    'powershell.exe',
    path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    commandProcessor,
    'cmd.exe',
    path.join(systemRoot, 'System32', 'cmd.exe'),
  ]
  return uniqueCandidates(candidates, 'win32')
}

export function shellCandidates(options: TerminalShellResolutionOptions) {
  const platform = options.platform ?? osPlatform()
  return platform === 'win32'
    ? windowsShellCandidates(options.environment)
    : posixShellCandidates(options.environment, {
        platform,
        ...(options.accountShell === undefined ? {} : { accountShell: options.accountShell }),
      })
}

/**
 * Resolve candidates immediately before spawn. Absolute paths must exist;
 * PATH-resolved names stay eligible because statting a bare command checks the
 * working directory rather than PATH (the previous Windows failure mode).
 */
export function existingShells(options: TerminalShellResolutionOptions) {
  const platform = options.platform ?? osPlatform()
  const candidates = shellCandidates({ ...options, platform })
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const present = yield* Effect.forEach(
        candidates,
        (candidate) =>
          isAbsolutePath(candidate.command, platform)
            ? fs.stat(candidate.command).pipe(
                Effect.map((info) => info.type === 'File'),
                Effect.catch((error) =>
                  isPlatformFailure(error, 'NotFound', 'BadResource')
                    ? Effect.succeed(false)
                    : Effect.fail(error),
                ),
              )
            : Effect.succeed(true),
        { concurrency: 'unbounded' },
      )
      return candidates.filter((_candidate, index) => present[index])
    }),
  )
}

/** Absolute, existing-directory validation for a terminal Working path. */
export async function validateTerminalCwd(cwd: string) {
  const candidate = cwd.trim()
  if (candidate.length === 0 || !platformPath().isAbsolute(candidate)) return null
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* fs.stat(candidate).pipe(
        Effect.map((info) => (info.type === 'Directory' ? candidate : null)),
        Effect.orElseSucceed(() => null),
      )
    }),
  )
}

function uniqueCandidates(commands: readonly (string | undefined)[], platform: NodeJS.Platform) {
  const seen = new Set<string>()
  const candidates: TerminalShellCandidate[] = []
  for (const value of commands) {
    const command = value?.trim()
    if (!command) continue
    const key = platform === 'win32' ? command.toLowerCase() : command
    if (seen.has(key)) continue
    seen.add(key)
    candidates.push({
      command,
      args: shellStartupArgs(command, platform),
      label: shellExecutableName(command),
    })
  }
  return candidates
}

function shellStartupArgs(command: string, platform: NodeJS.Platform) {
  const executable = shellExecutableName(command).toLowerCase()
  if (platform === 'win32') {
    if (executable === 'pwsh.exe' || executable === 'powershell.exe') return ['-NoLogo']
    return []
  }

  if (executable === 'pwsh' || executable === 'powershell') return ['-Login', '-NoLogo']
  if (executable === 'bash') return ['--login', '-i']
  if (executable === 'fish') return ['--login', '--interactive']
  if (executable === 'csh' || executable === 'tcsh') return ['-l']
  if (
    executable === 'sh' ||
    executable === 'dash' ||
    executable === 'ksh' ||
    executable === 'mksh'
  ) {
    return ['-l', '-i']
  }
  if (executable === 'zsh') return ['-l', '-i', '-o', 'nopromptsp']
  return []
}

function shellExecutableName(command: string) {
  const normalized = command.replaceAll('\\', '/')
  return normalized.split('/').pop() ?? command
}

function readAccountShell() {
  try {
    const shell = currentUserInfo().shell?.trim()
    return shell && shell.length > 0 ? shell : undefined
  } catch {
    return undefined
  }
}

function readEnvironmentValue(environment: Readonly<Record<string, string>>, name: string) {
  const normalizedName = name.toUpperCase()
  for (const [key, value] of Object.entries(environment)) {
    if (key.toUpperCase() === normalizedName) return value
  }
  return undefined
}

function isAbsolutePath(candidate: string, platform: NodeJS.Platform) {
  return platformPathFor(platform === 'win32' ? 'win32' : 'posix').isAbsolute(candidate)
}
