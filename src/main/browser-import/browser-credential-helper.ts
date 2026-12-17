import { environmentVariables } from '../env-live-schema'
import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as Stream from 'effect/Stream'
import { BROWSER_IMPORT_LIMITS } from '@shared/types/browser-import'
import { getBrowserCredentialChildEnv } from '../env'
import { platformPathFor, runPlatformEffect } from '../platform/platform-services'
import { BrowserImportError, browserImportError } from './browser-import-errors'

export interface CredentialHelperResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}

export interface CredentialHelperOptions {
  readonly timeoutMs?: number
}

const CREDENTIAL_HELPER_FORCE_KILL_MS = 1_000

/** A helper's output stream as text, failing once it passes the credential output bound. */
function boundedText(stream: Stream.Stream<Uint8Array, unknown>) {
  const chunks: Uint8Array[] = []
  let total = 0
  return Stream.runForEach(stream, (chunk) => {
    total += chunk.byteLength
    if (total > BROWSER_IMPORT_LIMITS.CREDENTIAL_OUTPUT_BYTES) {
      return Effect.fail(
        new BrowserImportError(
          'resource-limit',
          'The browser credential helper returned too much data.',
        ),
      )
    }
    chunks.push(chunk)
    return Effect.void
  }).pipe(
    Effect.map(() => {
      const bytes = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    }),
  )
}

/**
 * Runs an OS credential helper with `input` on standard input and collects its output. Past its
 * deadline or its output bound it is stopped (SIGTERM, then SIGKILL a second later) before the
 * call fails.
 */
export function runCredentialHelper(
  command: string,
  args: readonly string[],
  input?: string,
  options: CredentialHelperOptions = {},
) {
  const timeoutMs = options.timeoutMs ?? BROWSER_IMPORT_LIMITS.CREDENTIAL_HELPER_TIMEOUT_MS
  const helper = Effect.gen(function* () {
    const handle = yield* ChildProcess.make(command, [...args], {
      env: getBrowserCredentialChildEnv(),
      shell: false,
      windowsHide: true,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      killSignal: 'SIGTERM',
      forceKillAfter: CREDENTIAL_HELPER_FORCE_KILL_MS,
    })
    const [, stdout, stderr, status] = yield* Effect.all(
      [
        Stream.run(
          input === undefined ? Stream.empty : Stream.make(new TextEncoder().encode(input)),
          handle.stdin,
        ),
        boundedText(handle.stdout),
        boundedText(handle.stderr),
        handle.exitStatus,
      ],
      { concurrency: 'unbounded' },
    )
    const result: CredentialHelperResult = {
      exitCode: status._tag === 'Exited' ? status.code : null,
      stdout,
      stderr,
    }
    return result
  })
  return runPlatformEffect(
    Effect.scoped(helper).pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () =>
          Effect.fail(
            new BrowserImportError('keychain-unavailable', 'The OS credential helper timed out.'),
          ),
      }),
    ),
  ).catch((cause: unknown) => {
    throw browserImportError(cause, 'keychain-unavailable', 'The OS credential helper failed.')
  })
}

export function windowsPowerShellExecutable() {
  const environment = environmentVariables(getBrowserCredentialChildEnv())
  const windowsRoot = environment.SystemRoot ?? environment.WINDIR
  return windowsRoot
    ? platformPathFor('win32').join(
        windowsRoot,
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      )
    : 'powershell.exe'
}
