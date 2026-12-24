import { homeDirectory } from '../adapters/platform/platform-info'
import * as Cause from 'effect/Cause'
import { userFacingErrorText } from '@shared/utils/user-facing-error'

const MAX_CAUSE_DEPTH = 6

function readString(value: object, key: string) {
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' && field.length > 0 ? field : null
}

/**
 * The text of the `Error` that `Effect.runPromise` rejects with when its fiber was only
 * interrupted. A failed run rejects with its squashed cause: the first failure, else the first
 * defect, else this error, since an interruption has no error of its own.
 */
const INTERRUPTED_RUN_MESSAGE = 'All fibers interrupted without error'

/** Whether a rejected `Effect.runPromise` was interrupted rather than failed. */
export function isInterruptedRunRejection(error: unknown) {
  return (
    error instanceof Error &&
    Object.getPrototypeOf(error) === Error.prototype &&
    error.message === INTERRUPTED_RUN_MESSAGE
  )
}

/**
 * `Cause.pretty`, except that a cause holding only interruptions reads as one line, as it did in
 * Effect 3. Effect 4 prints an `InterruptError` with the interrupting fibers' trace, which is noise
 * in a message a person reads.
 */
export function prettyCause(cause: Cause.Cause<unknown>) {
  return Cause.hasInterruptsOnly(cause)
    ? 'All fibers interrupted without errors.'
    : Cause.pretty(cause)
}

/** An object with nothing that identifies it is named by its class; its fields may hold secrets. */
function className(value: object) {
  const { constructor } = value
  return typeof constructor === 'function' && constructor.name ? constructor.name : 'Object'
}

function describeOne(error: unknown) {
  if (typeof error !== 'object' || error === null) return String(error)
  const tag = readString(error, '_tag') ?? (error instanceof Error ? error.name : null)
  const message = readString(error, 'message')
  const operation = readString(error, 'operation')
  const code = readString(error, 'code')
  const label = [tag, operation ? `(${operation})` : null].filter(Boolean).join(' ')
  const detail = [code && code !== tag ? code : null, message].filter(Boolean).join(': ')
  return [label, detail].filter(Boolean).join(': ') || className(error)
}

/**
 * A human-readable description of an error and its cause chain.
 *
 * Tagged errors such as `SessionProjectionRepositoryError` carry an empty `message`, so reading
 * `error.message` alone produced empty log fields and a generic error card for a failed turn save
 * (ADR 0037). This keeps the tag, the repository operation, and every cause.
 */
export function describeError(error: unknown) {
  if (error === undefined || error === null) return String(error)
  return errorCauseChain(error).map(describeOne).join(' <- ')
}

/** An `Error` with nothing but a message: its "Error" label tells a person nothing. */
function isPlainError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    error.name === 'Error' &&
    error.message.length > 0 &&
    readString(error, '_tag') === null &&
    readString(error, 'code') === null
  )
}

/**
 * {@link describeError} for a sentence a person reads: a plain `Error` in the chain is its message
 * alone, without the "Error: " label, so a failed launch's card does not read "Error: Could not
 * create a worktree…" (QA round 21). Tags, operations and codes stay, as they say what failed.
 */
export function describeErrorForPerson(error: unknown) {
  if (error === undefined || error === null) return String(error)
  return errorCauseChain(error)
    .map((one) => (isPlainError(one) ? one.message : describeOne(one)))
    .join(' <- ')
}

/** The error and each of its causes, outermost first. */
export function errorCauseChain(error: unknown) {
  const chain: unknown[] = []
  const seen = new Set<unknown>()
  let current: unknown = error
  for (
    let depth = 0;
    depth < MAX_CAUSE_DEPTH && current !== undefined && current !== null;
    depth += 1
  ) {
    if (seen.has(current)) break
    seen.add(current)
    chain.push(current)
    current =
      typeof current === 'object' && current !== null && 'cause' in current
        ? current.cause
        : undefined
  }
  return chain
}

/**
 * A failed request's message. `fetch` says only "fetch failed", so a cause that names the Host
 * proxy it could not reach takes its place (ADR 0107); the dispatcher names the proxy only for a
 * request sent through it.
 */
export function requestFailureMessage(error: unknown) {
  const named = errorCauseChain(error).find(
    (one) => one instanceof Error && one.message.startsWith('The proxy '),
  )
  const shown = named ?? error
  return shown instanceof Error ? shown.message : String(shown)
}

/**
 * Error detail that is safe to publish beyond the Host log: to the renderer, the CLI, and
 * feedback reports.
 *
 * Secrets are redacted, the home directory is abbreviated, and the text is bounded. The full,
 * unredacted cause stays in the Host log only.
 */
export function userFacingErrorDetail(detail: string) {
  return userFacingErrorText(detail, homeDirectory())
}
