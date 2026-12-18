/**
 * How OpenWaggle starts its built-in Windows PowerShell helpers (the Session Host's user-only
 * security helper and its headless launcher).
 *
 * The helper program reaches PowerShell on standard input, never on its command line. Antivirus
 * behaviour shields judge a PowerShell process by its command line: Avast's Behavior Shield
 * blocked `powershell.exe -ExecutionPolicy Bypass -EncodedCommand <base64>` as IDP.HELU.PSE96
 * (issue #446), the shape malware droppers use, and the Session Host then never started. A helper
 * started as `powershell.exe -NoLogo -NoProfile -NonInteractive -Command -` carries nothing on its
 * command line to judge, and keeps the default execution policy, which does not apply to commands.
 *
 * `-Command -` runs standard input one line at a time, so the whole program travels as one ASCII
 * line: the script's lines as single-quoted literals, joined into a script block, called with the
 * request as its only argument. The request is JSON whose non-ASCII characters are `\u` escapes,
 * so no console code page can change it, and single-quoted, so it is data, never code.
 */
import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import type { ChildProcessHandle } from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'

export const WINDOWS_POWERSHELL_HELPER_ARGUMENTS: readonly string[] = [
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  '-',
]

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/u
const NON_PRINTABLE_ASCII = /[^\x20-\x7e]/gu
const ESCAPE = String.fromCharCode(0x1b)
/** Terminal mode sequences a PowerShell host may write around a helper's output. */
const TERMINAL_CONTROL_SEQUENCE = new RegExp(`${ESCAPE}\\[[0-9;?]*[A-Za-z]`, 'gu')
const UNICODE_ESCAPE_WIDTH = 4
const HEXADECIMAL = 16

/** Windows PowerShell 5.1, which every supported Windows ships, by its absolute path. */
export function windowsPowerShellExecutable(systemRoot: string | undefined) {
  // A Windows path built as text, whatever this process runs on: the helper only runs on Windows,
  // and its tests read the path on every platform.
  const root = (systemRoot || 'C:\\Windows').replaceAll('/', '\\').replace(/\\+$/u, '')
  return [root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'].join('\\')
}

function singleQuoted(text: string) {
  return `'${text.replaceAll("'", "''")}'`
}

function asciiJson(value: unknown) {
  const json = JSON.stringify(value)
  if (json === undefined) throw new Error('A PowerShell helper request must be JSON.')
  // JSON keeps every character as an escape, so the request survives any console code page.
  return json.replace(NON_PRINTABLE_ASCII, (character) =>
    Array.from(
      { length: character.length },
      (_, index) =>
        // One escape per UTF-16 code unit, so a character outside the BMP keeps both surrogates.
        `\\u${character.charCodeAt(index).toString(HEXADECIMAL).padStart(UNICODE_ESCAPE_WIDTH, '0')}`,
    ).join(''),
  )
}

/**
 * The single line a helper started with {@link WINDOWS_POWERSHELL_HELPER_ARGUMENTS} reads from
 * standard input: it runs `script`, whose `param([string]$RequestJson)` receives `request` as JSON.
 */
export function windowsPowerShellHelperInput(script: string, request: unknown) {
  const lines = script.split(/\r?\n/u)
  // PowerShell also reads typographic quotes as quotes, so only printable ASCII is literal-safe.
  if (!lines.every((line) => PRINTABLE_ASCII.test(line))) {
    throw new Error('A PowerShell helper script must be printable ASCII.')
  }
  const program = `[string]::Join([char]10, [string[]]@(${lines.map(singleQuoted).join(',')}))`
  return `& ([scriptblock]::Create(${program})) ${singleQuoted(asciiJson(request))}\n`
}

/** A helper's standard output without the terminal mode sequences its host may add, trimmed. */
export function windowsPowerShellHelperOutput(stdout: string) {
  return stdout.replace(TERMINAL_CONTROL_SEQUENCE, '').trim()
}

/** How a helper run ended, for each caller to turn into its own error. */
export type WindowsPowerShellHelperOutcome =
  | {
      readonly kind: 'exited'
      readonly exitCode: number | null
      readonly signalCode: string | null
      readonly stdout: string
      readonly stderr: string
    }
  | { readonly kind: 'timed-out'; readonly stderr: string }
  | { readonly kind: 'output-limit' }
  | { readonly kind: 'spawn-failed'; readonly cause: unknown }
  | { readonly kind: 'input-failed'; readonly cause: unknown }
  | { readonly kind: 'output-failed'; readonly cause: unknown }

export interface WindowsPowerShellHelperRun {
  /** What the helper reads on standard input: {@link windowsPowerShellHelperInput}. */
  readonly input: string
  readonly systemRoot: string | undefined
  /** The helper's whole environment; nothing else is inherited. */
  readonly env: Readonly<Record<string, string | undefined>>
  readonly timeoutMs: number
  readonly maxOutputBytes: number
  /** `each`: each stream may hold `maxOutputBytes`; `together`: both together. */
  readonly outputBound: 'each' | 'together'
}

class HelperOutputLimit {
  readonly kind = 'output-limit'
}

/** Reads a helper's output streams as text, within the run's bound. */
function collectOutput(handle: ChildProcessHandle, run: WindowsPowerShellHelperRun) {
  const text = { stdout: '', stderr: '' }
  const bytes = { stdout: 0, stderr: 0 }
  const read = (name: 'stdout' | 'stderr', stream: ChildProcessHandle['stdout']) => {
    const decoder = new TextDecoder()
    return Stream.runForEach(stream, (chunk) => {
      bytes[name] += chunk.byteLength
      const used = run.outputBound === 'each' ? bytes[name] : bytes.stdout + bytes.stderr
      if (used > run.maxOutputBytes) return Effect.fail(new HelperOutputLimit())
      text[name] += decoder.decode(chunk, { stream: true })
      return Effect.void
    }).pipe(Effect.tap(() => Effect.sync(() => (text[name] += decoder.decode()))))
  }
  return {
    text,
    all: Effect.all([read('stdout', handle.stdout), read('stderr', handle.stderr)], {
      concurrency: 'unbounded',
      discard: true,
    }),
  }
}

/**
 * Starts the Windows PowerShell helper, hands it `input` on standard input and collects its output
 * until it exits, within the run's time and output bounds. The helper is killed when the run ends
 * early: past its time, past its output bound, or when its streams fail.
 */
const outcome = (value: WindowsPowerShellHelperOutcome) => value

export function runWindowsPowerShellHelper(run: WindowsPowerShellHelperRun) {
  const helper = Effect.gen(function* () {
    const handle = yield* ChildProcess.make(
      windowsPowerShellExecutable(run.systemRoot),
      [...WINDOWS_POWERSHELL_HELPER_ARGUMENTS],
      {
        env: { ...run.env },
        windowsHide: true,
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
      },
    ).pipe(Effect.mapError((cause) => outcome({ kind: 'spawn-failed', cause })))
    const output = collectOutput(handle, run)
    const delivered = Stream.run(
      Stream.make(new TextEncoder().encode(run.input)),
      handle.stdin,
    ).pipe(Effect.mapError((cause) => outcome({ kind: 'input-failed', cause })))
    const exited = Effect.all(
      [
        delivered,
        output.all.pipe(
          Effect.mapError((cause) =>
            outcome(
              cause instanceof HelperOutputLimit
                ? { kind: 'output-limit' }
                : { kind: 'output-failed', cause },
            ),
          ),
        ),
        handle.exitStatus.pipe(
          Effect.mapError((cause) => outcome({ kind: 'output-failed', cause })),
        ),
      ],
      { concurrency: 'unbounded' },
    ).pipe(
      Effect.map(([, , status]) =>
        outcome({
          kind: 'exited',
          exitCode: status._tag === 'Exited' ? status.code : null,
          signalCode: status._tag === 'Signaled' ? status.signal : null,
          stdout: output.text.stdout,
          stderr: output.text.stderr,
        }),
      ),
    )
    return yield* exited.pipe(
      Effect.timeoutOrElse({
        duration: run.timeoutMs,
        orElse: () =>
          Effect.succeed<WindowsPowerShellHelperOutcome>({
            kind: 'timed-out',
            stderr: output.text.stderr,
          }),
      }),
      Effect.onExit((exit) =>
        exit._tag === 'Success' && exit.value.kind === 'exited'
          ? Effect.void
          : handle.kill().pipe(Effect.ignore),
      ),
    )
  })
  return Effect.scoped(helper).pipe(Effect.catch((outcome) => Effect.succeed(outcome)))
}
