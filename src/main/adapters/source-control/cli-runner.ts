import { getSourceControlCliEnv } from '../../env'
import { type ChildRunResult, runChildProcess } from '../git/child-process-run'
import { isPlatformFailure } from '../../platform/platform-file-errors'

const SOURCE_CONTROL_CLI_TIMEOUT_MS = 60_000

export interface CliResult {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
  /** True when the executable itself was not found (ENOENT). */
  readonly missing: boolean
  /** True when it was stopped at `maxBuffer` or the time limit: the output is only its start. */
  readonly cut?: boolean
}

/**
 * Run a CLI tool (gh/glab) without throwing. Returns a normalized result;
 * a missing executable is reported via `missing: true` rather than throwing.
 */
export interface CliRunOptions {
  /** A complete child environment built by `env.ts` (for example one Provider account's token). */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Text written to the CLI's standard input, which is then closed: a request body, for one. */
  readonly input?: string
  /** Bytes kept of each of stdout and stderr; past it the CLI is stopped. */
  readonly maxBuffer?: number
}

export async function runCli(
  command: string,
  args: readonly string[],
  cwd: string,
  options: CliRunOptions = {},
) {
  const ran = await runChildProcess(command, args, {
    ...options,
    cwd,
    env: options.env ?? getSourceControlCliEnv(),
    timeoutMs: SOURCE_CONTROL_CLI_TIMEOUT_MS,
  })
  return cliResult(ran)
}

function cliResult(ran: ChildRunResult) {
  // Not found, or found but not executable: both mean the provider CLI is unusable, so they are
  // treated the same (surfaced as unavailable).
  const missing =
    isPlatformFailure(ran.error, 'NotFound') || isPlatformFailure(ran.error, 'PermissionDenied')
  const result: CliResult = {
    stdout: ran.stdout,
    stderr: ran.stderr,
    code: ran.exit?._tag === 'Exited' ? ran.exit.code : 1,
    missing,
    cut: ran.timedOut || ran.maxBufferExceeded,
  }
  return result
}
