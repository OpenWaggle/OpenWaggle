/**
 * The message of a report about an Electron helper or renderer process that ended abnormally.
 * Both scrubbers, the app's and the statistics endpoint's, rebuild it from the report's tags
 * instead of keeping the text sent, and only from the process types and reasons Electron defines
 * and an integer exit code, so it can hold no user content. The endpoint does it too because
 * releases up to 1.0.0-beta.58 send the message as `unknown` beside the same tags. Like the other
 * rules it uses no path alias, so the endpoint can bundle it.
 */
import { isObjectValue } from '../utils/object-shape'

/** Tags naming an Electron process that ended, how it ended and its exit code. */
export const EXITED_PROCESS_TAG = 'openwaggle.exited_process'
export const PROCESS_EXIT_TAG = 'openwaggle.process_exit'
export const PROCESS_EXIT_CODE_TAG = 'openwaggle.process_exit_code'

/** Electron's child process types, and `renderer` for a window's page. */
const EXITED_PROCESSES: ReadonlySet<unknown> = new Set([
  'renderer',
  'GPU',
  'Utility',
  'Zygote',
  'Sandbox helper',
  'Pepper Plugin',
  'Pepper Plugin Broker',
  'Unknown',
])

/** How an Electron child or renderer process may end that is reported as an error event. */
export const REPORTED_PROCESS_EXITS: ReadonlySet<unknown> = new Set([
  'abnormal-exit',
  'crashed',
  'oom',
  'launch-failed',
  'integrity-failure',
])

/** A POSIX status or signal, or a Windows exit code, which Electron gives as a signed integer. */
const EXIT_CODE_PATTERN = /^-?\d{1,10}$/u

/** The message a report's process exit tags stand for, if they name a reported process exit. */
export function processExitReportMessage(tags: unknown) {
  if (!isObjectValue(tags)) return undefined
  const exitedProcess: unknown = Reflect.get(tags, EXITED_PROCESS_TAG)
  const reason: unknown = Reflect.get(tags, PROCESS_EXIT_TAG)
  if (!EXITED_PROCESSES.has(exitedProcess) || !REPORTED_PROCESS_EXITS.has(reason)) return undefined
  const exitCode = String(Reflect.get(tags, PROCESS_EXIT_CODE_TAG))
  const suffix = EXIT_CODE_PATTERN.test(exitCode) ? ` (exit code ${exitCode})` : ''
  return `'${String(exitedProcess)}' process exited with '${String(reason)}'${suffix}`
}
