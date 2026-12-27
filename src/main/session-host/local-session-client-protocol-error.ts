import {
  isSessionHostErrorKind,
  type SessionHostErrorKind,
} from '@shared/domain/session-host-refusals'
import { SessionHostUnreachableError } from './session-host-unreachable-error'

interface LocalSessionClientProtocolErrorOptions extends ErrorOptions {
  readonly retryable?: boolean
  /** The kind the Session Host gave the failure (ADR 0063); absent from a client-side failure. */
  readonly errorKind?: SessionHostErrorKind
}

export class LocalSessionClientProtocolError extends Error {
  readonly retryable: boolean | undefined
  readonly errorKind: SessionHostErrorKind | undefined

  readonly code: string

  constructor(code: string, message: string, options?: LocalSessionClientProtocolErrorOptions) {
    super(message, options)
    this.code = code
    this.name = 'LocalSessionClientProtocolError'
    this.retryable = options?.retryable
    this.errorKind = options?.errorKind
  }
}

export function localSessionClientProtocolError(value: unknown, fallbackMessage: string) {
  if (typeof value !== 'object' || value === null) {
    return new LocalSessionClientProtocolError('protocol_error', fallbackMessage)
  }
  const code = 'code' in value && typeof value.code === 'string' ? value.code : 'protocol_error'
  const message =
    'message' in value && typeof value.message === 'string' && value.message.length > 0
      ? value.message
      : fallbackMessage
  const retryable =
    'retryable' in value && typeof value.retryable === 'boolean' ? value.retryable : undefined
  const errorKind =
    'errorKind' in value && isSessionHostErrorKind(value.errorKind) ? value.errorKind : undefined
  return new LocalSessionClientProtocolError(code, message, {
    ...(retryable === undefined ? {} : { retryable }),
    ...(errorKind === undefined ? {} : { errorKind }),
  })
}

/** The Session Host cannot be reached, started, or spoken to by this client. */
export class LocalSessionHostUnavailableError extends SessionHostUnreachableError {
  override readonly name = 'LocalSessionHostUnavailableError'
  /**
   * The Host answered, but speaks no revision this client can use. A restart must not take it for a
   * Host that does not answer: it would end one that works (ADR 0109).
   */
  readonly incompatible: boolean

  constructor(message: string, options?: { readonly incompatible: boolean }) {
    super(message)
    this.incompatible = options?.incompatible ?? false
  }
}

/**
 * The Session Host's socket refused, reset or closed the call (`ENOENT`, `ECONNREFUSED`,
 * `ECONNRESET`, `ECONNABORTED`, `EPIPE`): its process is gone or going. Node's own text names the
 * socket path and its code, so a window reads one of two sentences and this name instead; the code
 * stays, so `isLocalSessionHostUnavailable` still recognises it. A call that could change
 * something and failed on a `read` or `write` may have been run by the Host, so that sentence says
 * a change may have been made; a read, or a failed `connect`, which sent nothing, says only that
 * the Host could not be reached. Both heal by waiting for a read, which is safe to read again.
 */
export class LocalSessionHostSocketError extends SessionHostUnreachableError {
  override readonly name = 'LocalSessionHostSocketError'
  readonly code: string

  constructor(code: string, changeMayBeLost: boolean, cause: unknown) {
    super(
      !changeMayBeLost
        ? 'The Session Host could not be reached.'
        : 'The connection to the Session Host was lost before it answered, so a change may or may not have been made; check before you try again.',
      { cause },
    )
    this.code = code
  }
}

const UNAVAILABLE_SOCKET_CODES: ReadonlySet<unknown> = new Set([
  'ENOENT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
])

/** The code of a socket failure that means the Host is not answering, else null. */
export function unavailableSocketCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  return typeof error.code === 'string' && UNAVAILABLE_SOCKET_CODES.has(error.code)
    ? error.code
    : null
}

/** The calls a socket makes: a failure of any other (`open`, `spawn …`) is not the Host's socket. */
const SOCKET_SYSCALLS: ReadonlySet<unknown> = new Set(['connect', 'read', 'write'])

/**
 * The error a window's call ends with: a raw failure of the Host's socket (one of
 * `unavailableSocketCode`'s codes, raised by a socket call) becomes the named, marked
 * `LocalSessionHostSocketError`, so the renderer reads a plain sentence and can tell a Host it
 * cannot reach yet by name. Anything else is returned as is: a credential file that cannot be
 * read, a Host executable that cannot be started, and the Host's own answer, whatever its code.
 * `mayChange` says whether the call could have changed something (it is not a read).
 */
export function namedLocalSessionHostFailure(error: unknown, mayChange: boolean) {
  if (error instanceof SessionHostUnreachableError) return error
  if (error instanceof LocalSessionClientProtocolError) return error
  const code = unavailableSocketCode(error)
  if (code === null || typeof error !== 'object' || error === null) return error
  const syscall = 'syscall' in error ? error.syscall : undefined
  if (!SOCKET_SYSCALLS.has(syscall)) return error
  return new LocalSessionHostSocketError(code, mayChange && syscall !== 'connect', error)
}

/** The Session Host did not answer within the client's wait. */
export class LocalSessionClientTimeoutError extends SessionHostUnreachableError {
  override readonly name = 'LocalSessionClientTimeoutError'
}

/** An older Session Host is handing over to this version and is not serving requests yet. */
export class LocalSessionHostUpgradePendingError extends SessionHostUnreachableError {
  override readonly name = 'LocalSessionHostUpgradePendingError'
  readonly code = 'host_upgrade_pending'

  readonly hostInstanceId: string
  readonly blockingRuns: readonly { readonly sessionId: string; readonly runId: string }[]
  readonly blockingOperations: readonly {
    readonly operationId: string
    readonly operation: string
    readonly targetScope: string
  }[]

  constructor(
    hostInstanceId: string,
    blockingRuns: readonly { readonly sessionId: string; readonly runId: string }[],
    blockingOperations: readonly {
      readonly operationId: string
      readonly operation: string
      readonly targetScope: string
    }[],
  ) {
    const blockerCount = blockingRuns.length + blockingOperations.length
    super(
      blockerCount === 0
        ? 'The existing Local Session Host is releasing ownership for a safe version handoff.'
        : `The existing Local Session Host is draining ${blockerCount} active ${blockerCount === 1 ? 'operation' : 'operations'} before a safe version handoff.`,
    )
    this.hostInstanceId = hostInstanceId
    this.blockingRuns = blockingRuns
    this.blockingOperations = blockingOperations
  }
}
