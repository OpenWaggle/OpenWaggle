import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { applicationCliStdout } from './electron-cli-stdout'
import { stopProcessTree } from './qa/child-process-lifecycle'
import { prepareQaProfileRemoval, shutdownSessionHostForQa } from './qa/session-host-shutdown'
import { buildSafeElectronEnvironment } from './safe-electron-environment'
import { Schema, unknownField } from '@shared/schema'

const FIRST_USER_ARGUMENT_INDEX = 2
const CLI_TIMEOUT_MS = 30_000
const CLI_MAX_OUTPUT_BYTES = 10 * 1024 * 1024
const WINDOWS_COMMAND_PROCESSOR = 'cmd.exe'

interface CliResult {
  readonly stdout: string
  readonly stderr: string
}

export class InstalledCliProcessTreeExitUnprovenError extends AggregateError {}

interface RunInstalledCliOptions {
  readonly maxOutputBytes?: number
  readonly timeoutMs?: number
  /** The exit status that counts as success; usage errors deliberately exit with 2. */
  readonly expectedExitCode?: number
}

const USAGE_EXIT_CODE = 2
const SEMANTIC_VERSION = /\d+\.\d+\.\d+/

interface VerifyInstalledCliDependencies {
  readonly environmentOverrides?: Readonly<Record<string, string>>
  readonly createProfile?: () => Promise<string>
  readonly runCli?: (
    command: string,
    args: readonly string[],
    environment: Record<string, string>,
    platform: NodeJS.Platform,
    options?: RunInstalledCliOptions,
  ) => Promise<CliResult>
  readonly shutdownAndRemoveProfile?: (userDataRoot: string) => Promise<void>
  readonly shutdownProfile?: (userDataRoot: string) => Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function windowsCommand(command: string, args: readonly string[]) {
  return {
    command: WINDOWS_COMMAND_PROCESSOR,
    args: ['/d', '/s', '/c', `"${command}" ${args.join(' ')}`],
  }
}

function installedCliProcess(command: string, args: readonly string[], platform: NodeJS.Platform) {
  return platform === 'win32' ? windowsCommand(command, args) : { command, args }
}

export function shouldUseWindowsVerbatimArguments(platform: NodeJS.Platform) {
  return platform === 'win32'
}

export function runInstalledCli(
  command: string,
  args: readonly string[],
  environment: Record<string, string>,
  platform: NodeJS.Platform,
  options: RunInstalledCliOptions = {},
) {
  const processInput = installedCliProcess(command, args, platform)
  const maxOutputBytes = options.maxOutputBytes ?? CLI_MAX_OUTPUT_BYTES
  const expectedExitCode = options.expectedExitCode ?? 0
  const timeoutMs = options.timeoutMs ?? CLI_TIMEOUT_MS
  return new Promise<CliResult>((resolve, reject) => {
    const child = spawn(processInput.command, [...processInput.args], {
      detached: platform !== 'win32',
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // cmd.exe parses the complete tail after /c itself. Node's CRT escaping would otherwise
      // turn the command token's quotes into literal backslashes before cmd receives them.
      windowsVerbatimArguments: shouldUseWindowsVerbatimArguments(platform),
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let outputBytes = 0
    let outcomeOwned = false
    const rejectAfterTreeCleanup = (failure: Error) => {
      if (outcomeOwned) return
      outcomeOwned = true
      clearTimeout(timer)
      void stopProcessTree(child).then(
        () => reject(failure),
        (cleanupError: unknown) =>
          reject(
            new InstalledCliProcessTreeExitUnprovenError(
              [failure, cleanupError],
              'Installed OpenWaggle CLI failed and process-tree cleanup was not proven.',
            ),
          ),
      )
    }
    const collect = (target: Buffer[]) => (chunk: Buffer) => {
      if (outcomeOwned) return
      outputBytes += chunk.byteLength
      if (outputBytes > maxOutputBytes) {
        rejectAfterTreeCleanup(
          new Error('Installed OpenWaggle CLI exceeded the verification output limit.'),
        )
        return
      }
      target.push(chunk)
    }
    child.stdout.on('data', collect(stdout))
    child.stderr.on('data', collect(stderr))
    child.once('error', (error) => {
      if (outcomeOwned) return
      outcomeOwned = true
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code, signal) => {
      if (outcomeOwned) return
      outcomeOwned = true
      clearTimeout(timer)
      const stderrText = Buffer.concat(stderr).toString()
      if (code !== expectedExitCode) {
        reject(
          new Error(
            `Installed OpenWaggle CLI exited with ${String(code ?? signal)}: ${stderrText}`,
          ),
        )
        return
      }
      resolve({ stdout: Buffer.concat(stdout).toString(), stderr: stderrText })
    })
    const timer = setTimeout(
      () =>
        rejectAfterTreeCleanup(
          new Error(`Installed OpenWaggle CLI timed out after ${String(timeoutMs)}ms.`),
        ),
      timeoutMs,
    )
  })
}

/** The envelope names the command by its path after `openwaggle` (ADR 0063). */
const sessionsListResponseSchema = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  type: Schema.Literal('response'),
  command: Schema.Literal('hive list'),
  result: unknownField,
})

export function assertInstalledCliResponse(stdout: string, platform: NodeJS.Platform) {
  const normalized = applicationCliStdout(stdout, platform)
  const parsed: unknown = JSON.parse(normalized)
  if (!Schema.is(sessionsListResponseSchema)(parsed) || !isRecord(parsed.result)) {
    throw new Error('Installed OpenWaggle CLI returned an invalid sessions list response.')
  }
}

/**
 * The installed command must answer help, version, and typos itself instead of opening the
 * desktop app, through every platform's shim (the Linux output descriptor, the Windows `--`).
 */
export async function verifyInstalledCliDiscovery(
  command: string,
  environment: Record<string, string>,
  platform: NodeJS.Platform,
  runCli: NonNullable<VerifyInstalledCliDependencies['runCli']> = runInstalledCli,
) {
  const version = await runCli(command, ['--version'], environment, platform)
  if (!SEMANTIC_VERSION.test(version.stdout)) {
    throw new Error('Installed OpenWaggle CLI did not print its version for --version.')
  }
  const help = await runCli(command, ['--help'], environment, platform)
  if (!help.stdout.includes('Usage:') || !help.stdout.includes('Commands:')) {
    throw new Error('Installed OpenWaggle CLI did not print its usage for --help.')
  }
  const typo = await runCli(command, ['hvie'], environment, platform, {
    expectedExitCode: USAGE_EXIT_CODE,
  })
  if (!typo.stderr.includes("Did you mean 'hive'?")) {
    throw new Error('Installed OpenWaggle CLI did not report a mistyped command.')
  }
}

async function defaultShutdownAndRemoveProfile(userDataRoot: string) {
  await shutdownSessionHostForQa(userDataRoot, (ownership) =>
    prepareQaProfileRemoval(userDataRoot, ownership),
  )
}

async function defaultShutdownProfile(userDataRoot: string) {
  await shutdownSessionHostForQa(userDataRoot, async () => undefined)
}

export async function verifyInstalledCli(
  command: string,
  platform: NodeJS.Platform = process.platform,
  dependencies: VerifyInstalledCliDependencies = {},
) {
  const createProfile =
    dependencies.createProfile ??
    (() => fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-installed-cli-')))
  const executeCli = dependencies.runCli ?? runInstalledCli
  const shutdownAndRemoveProfile =
    dependencies.shutdownAndRemoveProfile ?? defaultShutdownAndRemoveProfile
  const shutdownProfile = dependencies.shutdownProfile ?? defaultShutdownProfile
  const userDataRoot = await createProfile()
  const environment = {
    ...buildSafeElectronEnvironment({}),
    ...dependencies.environmentOverrides,
    ...(platform === 'linux' ? { APPIMAGE_EXTRACT_AND_RUN: '1' } : {}),
    OPENWAGGLE_AUTOMATION: '1',
    OPENWAGGLE_DISABLE_SINGLE_INSTANCE: '1',
    OPENWAGGLE_USER_DATA_DIR: userDataRoot,
  }
  let primaryFailure: { readonly error: unknown } | null = null
  try {
    const result = await executeCli(
      command,
      ['hive', 'list', '--all', '--limit', '1', '--json'],
      environment,
      platform,
    )
    assertInstalledCliResponse(result.stdout, platform)
    await verifyInstalledCliDiscovery(command, environment, platform, executeCli)
  } catch (error) {
    primaryFailure = { error }
  }

  if (primaryFailure?.error instanceof InstalledCliProcessTreeExitUnprovenError) {
    console.error(`[release-qa] retained installed-CLI profile: ${userDataRoot}`)
    try {
      await shutdownProfile(userDataRoot)
    } catch (cleanupError) {
      throw new AggregateError(
        [primaryFailure.error, cleanupError],
        'Installed CLI process-tree exit and Session Host shutdown both remain unproven.',
        { cause: cleanupError },
      )
    }
    throw primaryFailure.error
  }

  try {
    await shutdownAndRemoveProfile(userDataRoot)
  } catch (cleanupError) {
    console.error(`[release-qa] retained installed-CLI profile: ${userDataRoot}`)
    if (primaryFailure) {
      throw new AggregateError(
        [primaryFailure.error, cleanupError],
        'Installed CLI verification and Session Host cleanup both failed.',
        { cause: cleanupError },
      )
    }
    throw cleanupError
  }
  if (primaryFailure) throw primaryFailure.error
}

async function main() {
  const command = process.argv[FIRST_USER_ARGUMENT_INDEX]
  if (command === undefined || command.trim().length === 0) {
    throw new Error('Usage: verify-installed-cli.ts <installed-command>')
  }
  await verifyInstalledCli(path.resolve(command))
  console.log(`installed CLI verification passed: ${command}`)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
