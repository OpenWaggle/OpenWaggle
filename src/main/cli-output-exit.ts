import { CLI_EXIT } from './cli-error'
import { flushCliOutput } from './cli-output-flush'

/**
 * How a command ends once its output is written, whichever process runs it: the desktop app's
 * binary (`top-level-cli-exit.ts`) or the standalone build's Node entry (`node-command-entry.ts`).
 * Each passes its own way to end the process.
 */
export type ExitProcess = (exitCode: number) => void

/** A reader that stopped reading must not keep a finished command running. */
const EXIT_FLUSH_TIMEOUT_MS = 2_000

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** A reader that went away (`openwaggle --help | head -1`) is not a failure worth reporting. */
function isBrokenPipe(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EPIPE'
}

export async function exitAfterOutput(exitCode: number, exit: ExitProcess) {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    flushCliOutput().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, EXIT_FLUSH_TIMEOUT_MS)
    }),
  ])
  clearTimeout(timer)
  exit(exitCode)
}

/**
 * A closed pipe (`openwaggle run … 2>&1 | head`) reports EPIPE as a stream `error` event.
 * Unhandled, Electron shows a main-process error dialog and Node exits, so commands ignore stream
 * errors.
 */
let ignoringOutputStreamErrors = false

export function ignoreCliOutputStreamErrors() {
  if (ignoringOutputStreamErrors) return
  ignoringOutputStreamErrors = true
  const ignore = () => undefined
  process.stdout.on('error', ignore)
  process.stderr.on('error', ignore)
}

/** Writes a command's output, then exits with its code once the output has drained. */
export function writeOutputAndExit(input: {
  readonly write: () => Promise<void> | void
  readonly exitCode: number
  readonly writeStderr: (text: string) => Promise<void>
  readonly exit: ExitProcess
}) {
  void Promise.resolve()
    .then(input.write)
    .then(
      () => exitAfterOutput(input.exitCode, input.exit),
      (error: unknown) => {
        if (isBrokenPipe(error)) return exitAfterOutput(input.exitCode, input.exit)
        return input
          .writeStderr(`error: ${errorMessage(error)}\n`)
          .catch(() => undefined)
          .then(() => exitAfterOutput(CLI_EXIT.FAILURE, input.exit))
      },
    )
}
