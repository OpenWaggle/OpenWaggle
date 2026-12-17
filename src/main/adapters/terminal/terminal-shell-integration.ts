import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { homeDirectory } from '../platform/platform-info'
import type { TerminalShellCandidate } from './terminal-shell'
import {
  buildBashProfileWrapper,
  buildCmdPromptIntegration,
  buildFishPromptIntegration,
  buildPowerShellPromptIntegration,
  buildZshStartupScripts,
} from './terminal-shell-integration-scripts'

const OSC = '\u001b]'
const BEL = '\u0007'
const READINESS_NONCE_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u
const PRIVATE_DIRECTORY_MODE = 0o700
const PRIVATE_FILE_MODE = 0o600
const CMD_SCRIPT_NAME = 'prompt-readiness.cmd'

export interface PreparedTerminalShellLaunch {
  readonly args: readonly string[]
  readonly environment: Record<string, string>
  readonly integrated: boolean
  readonly cleanup: () => Promise<void>
}

/** Exact, generation-scoped prompt-end marker accepted by the runtime detector. */
export function terminalReadinessMarker(readinessNonce: string) {
  assertReadinessNonce(readinessNonce)
  return `${OSC}633;B;${readinessNonce}${BEL}`
}

/**
 * Add a readiness marker at the native prompt boundary for known shells.
 * Unknown shells remain untouched so the runtime can offer its explicit
 * "Send now" escape hatch instead of guessing incompatible startup flags.
 */
export async function prepareTerminalShellLaunch(
  candidate: TerminalShellCandidate,
  environment: Readonly<Record<string, string>>,
  readinessNonce: string,
) {
  assertReadinessNonce(readinessNonce)
  const shell = shellExecutableName(candidate.command).toLowerCase()

  if (shell === 'zsh') return prepareZshLaunch(candidate, environment, readinessNonce)
  if (shell === 'bash') return prepareBashLaunch(candidate, environment, readinessNonce)
  if (shell === 'fish') return prepareFishLaunch(candidate, environment, readinessNonce)
  if (
    shell === 'pwsh' ||
    shell === 'pwsh.exe' ||
    shell === 'powershell' ||
    shell === 'powershell.exe'
  ) {
    return preparePowerShellLaunch(candidate, environment, readinessNonce)
  }
  if (shell === 'cmd' || shell === 'cmd.exe') {
    return prepareCmdLaunch(candidate, environment, readinessNonce)
  }

  const launch: PreparedTerminalShellLaunch = {
    args: candidate.args,
    environment: { ...environment },
    integrated: false,
    cleanup: noCleanup,
  }
  return launch
}

/** The variables a shell's startup files are found by. */
interface ShellStartupEnvironment {
  readonly ZDOTDIR?: string
  readonly HOME?: string
}

async function prepareZshLaunch(
  candidate: TerminalShellCandidate,
  environment: Readonly<Record<string, string>>,
  readinessNonce: string,
) {
  const { ZDOTDIR: originalZdotdir }: ShellStartupEnvironment = environment
  const directory = await makeIntegrationDirectory('zsh', (directory) =>
    Object.entries(buildZshStartupScripts({ directory, originalZdotdir, readinessNonce })),
  )

  const launch: PreparedTerminalShellLaunch = {
    args: candidate.args,
    environment: { ...environment, ZDOTDIR: directory },
    integrated: true,
    cleanup: cleanupDirectoryOnce(directory),
  }
  return launch
}

async function prepareBashLaunch(
  candidate: TerminalShellCandidate,
  environment: Readonly<Record<string, string>>,
  readinessNonce: string,
) {
  const { HOME }: ShellStartupEnvironment = environment
  const originalHome = HOME ?? homeDirectory()
  const directory = await makeIntegrationDirectory('bash', (integrationHome) => [
    ['.bash_profile', buildBashProfileWrapper({ integrationHome, originalHome, readinessNonce })],
  ])

  const launch: PreparedTerminalShellLaunch = {
    args: candidate.args,
    environment: { ...environment, HOME: directory },
    integrated: true,
    cleanup: cleanupDirectoryOnce(directory),
  }
  return launch
}

function prepareFishLaunch(
  candidate: TerminalShellCandidate,
  environment: Readonly<Record<string, string>>,
  readinessNonce: string,
) {
  return {
    args: [...candidate.args, '--init-command', buildFishPromptIntegration(readinessNonce)],
    environment: { ...environment },
    integrated: true,
    cleanup: noCleanup,
  } satisfies PreparedTerminalShellLaunch
}

function preparePowerShellLaunch(
  candidate: TerminalShellCandidate,
  environment: Readonly<Record<string, string>>,
  readinessNonce: string,
) {
  return {
    args: [
      ...candidate.args,
      '-NoExit',
      '-Command',
      buildPowerShellPromptIntegration(readinessNonce),
    ],
    environment: { ...environment },
    integrated: true,
    cleanup: noCleanup,
  } satisfies PreparedTerminalShellLaunch
}

async function prepareCmdLaunch(
  candidate: TerminalShellCandidate,
  environment: Readonly<Record<string, string>>,
  readinessNonce: string,
) {
  const directory = await makeIntegrationDirectory('cmd', () => [
    [CMD_SCRIPT_NAME, buildCmdPromptIntegration(readinessNonce)],
  ])
  const launch: PreparedTerminalShellLaunch = {
    args: [...candidate.args, '/K', platformPath().join(directory, CMD_SCRIPT_NAME)],
    environment: { ...environment },
    integrated: true,
    cleanup: cleanupDirectoryOnce(directory),
  }
  return launch
}

function assertReadinessNonce(readinessNonce: string) {
  if (!READINESS_NONCE_PATTERN.test(readinessNonce)) {
    throw new Error('Terminal readiness nonce must be a non-empty base64url token.')
  }
}

function shellExecutableName(command: string) {
  const normalized = command.replaceAll('\\', '/')
  return normalized.split('/').pop() ?? command
}

/**
 * A private temporary folder holding the shell's startup `files` (name and contents, built from
 * the folder's path), made in one platform run per launch. A failed write removes the folder.
 */
function makeIntegrationDirectory(
  shell: string,
  files: (directory: string) => readonly (readonly [string, string])[],
) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectory({ prefix: `OpenWaggle terminal ${shell}-` })
      yield* fs.chmod(directory, PRIVATE_DIRECTORY_MODE).pipe(
        Effect.andThen(
          Effect.forEach(
            files(directory),
            ([name, contents]) =>
              fs.writeFileString(path.join(directory, name), contents, { mode: PRIVATE_FILE_MODE }),
            { concurrency: 'unbounded', discard: true },
          ),
        ),
        Effect.onError(() => Effect.ignore(fs.remove(directory, { recursive: true, force: true }))),
      )
      return directory
    }),
  )
}

function cleanupDirectoryOnce(directory: string) {
  let cleanupPromise: Promise<void> | undefined
  return () => {
    cleanupPromise ??= removeIntegrationDirectory(directory)
    return cleanupPromise
  }
}

function removeIntegrationDirectory(directory: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.remove(directory, { recursive: true, force: true })
    }),
  )
}

async function noCleanup() {}
