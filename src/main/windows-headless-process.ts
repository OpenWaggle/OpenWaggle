import { matchBy } from '@diegogbrisa/ts-match'
import { env } from './env'
import { runPlatformEffect } from './platform/platform-services'
import { WINDOWS_HEADLESS_PROCESS_SCRIPT } from './windows-headless-process-source'
import {
  runWindowsPowerShellHelper,
  type WindowsPowerShellHelperOutcome,
  windowsPowerShellHelperInput,
  windowsPowerShellHelperOutput,
} from './windows-powershell-helper'

const HELPER_TIMEOUT_MS = 20_000
const MAX_HELPER_OUTPUT_BYTES = 64 * 1024
const MAX_COMMAND_LINE_LENGTH = 32_766
const HELPER_SUCCESS = 'OW_HEADLESS_LAUNCHED'

interface WindowsHeadlessLaunchInput {
  readonly command: string
  readonly args: readonly string[]
  readonly environment: Readonly<Record<string, string | undefined>>
}

/** A drive-rooted (`C:\\…`) or rooted (`\\…`, UNC) Windows path, as Node's `win32.isAbsolute` reads it. */
const WINDOWS_ABSOLUTE_PATH = /^(?:[A-Za-z]:)?[\\/]/u

function quoteArgument(argument: string) {
  // Windows CRT parsing doubles backslashes before a quote and the closing quote.
  return `"${argument.replace(/(\\*)"/gu, '$1$1\\"').replace(/(\\+)$/u, '$1$1')}"`
}

export function windowsHeadlessCommandLine(command: string, args: readonly string[]) {
  if (!command || !WINDOWS_ABSOLUTE_PATH.test(command) || !/\.exe$/iu.test(command)) {
    throw new Error('The Windows headless executable must be an absolute .exe path.')
  }
  const values = [command, ...args]
  if (values.some((value) => value.includes('\0'))) {
    throw new Error('Windows headless process arguments must not contain NUL.')
  }
  const commandLine = values.map(quoteArgument).join(' ')
  if (commandLine.length > MAX_COMMAND_LINE_LENGTH) {
    throw new Error('Windows headless process arguments exceed the Windows command-line limit.')
  }
  return commandLine
}

/**
 * The launcher helper did not confirm the launch. `stage` and `win32Code` come only from its own
 * controlled diagnostic line, never from unrestricted stderr.
 */
export class WindowsHeadlessLaunchError extends Error {
  readonly stage: string
  readonly win32Code: number | null
  readonly exitCode: number | null
  readonly signalCode: string | null

  constructor(
    message: string,
    stage: string,
    win32Code: number | null,
    exitCode: number | null = null,
    signalCode: string | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.stage = stage
    this.win32Code = win32Code
    this.exitCode = exitCode
    this.signalCode = signalCode
    this.name = 'WindowsHeadlessLaunchError'
  }
}

function helperFailure(stderr: string, exitCode: number | null, signalCode: string | null) {
  const match = /OW_HEADLESS_ERROR:(compile|read-input|create-process):(-?\d+)/u.exec(stderr)
  const [, stage, code] = match ?? []
  return new WindowsHeadlessLaunchError(
    match
      ? `Windows headless process launch failed at ${stage} (Win32 code ${code}).`
      : 'Windows headless process helper did not confirm a successful launch.',
    stage ?? 'unconfirmed',
    code === undefined ? null : Number(code),
    exitCode,
    signalCode,
  )
}

export async function launchWindowsHeadlessProcess(input: WindowsHeadlessLaunchInput) {
  const commandLine = windowsHeadlessCommandLine(input.command, input.args)
  if (
    Object.entries(input.environment).some(
      ([key, value]) => key.includes('\0') || value?.includes('\0'),
    )
  ) {
    throw new Error('Windows headless process environment must not contain NUL.')
  }
  const helperInput = windowsPowerShellHelperInput(WINDOWS_HEADLESS_PROCESS_SCRIPT, {
    command: input.command,
    commandLine,
  })
  const outcome = await runPlatformEffect(
    runWindowsPowerShellHelper({
      input: helperInput,
      systemRoot: env.SystemRoot,
      env: input.environment,
      timeoutMs: HELPER_TIMEOUT_MS,
      maxOutputBytes: MAX_HELPER_OUTPUT_BYTES,
      outputBound: 'together',
    }),
  )
  throwUnlessLaunched(outcome)
}

function throwUnlessLaunched(outcome: WindowsPowerShellHelperOutcome) {
  matchBy(outcome, 'kind')
    .with('exited', ({ exitCode, signalCode, stdout, stderr }) => {
      if (exitCode !== 0 || windowsPowerShellHelperOutput(stdout) !== HELPER_SUCCESS) {
        throw helperFailure(stderr, exitCode, signalCode)
      }
    })
    .with('timed-out', () => {
      throw new WindowsHeadlessLaunchError(
        'Timed out starting the Windows headless process.',
        'timeout',
        null,
      )
    })
    .with('output-limit', () => {
      throw new Error('Windows headless process helper exceeded its output limit.')
    })
    .with('spawn-failed', ({ cause }) => {
      throw new WindowsHeadlessLaunchError(
        'Windows headless process helper could not start.',
        'spawn',
        null,
        null,
        null,
        { cause },
      )
    })
    .with('input-failed', ({ cause }) => {
      throw new Error('Windows launch input could not be delivered.', { cause })
    })
    .with('output-failed', ({ cause }) => {
      throw new Error('Windows launch output could not be read.', { cause })
    })
    .exhaustive()
}
