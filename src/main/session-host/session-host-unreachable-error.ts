import type { SessionHostUnreachableErrorName } from '@shared/domain/session-host-unreachable'

/**
 * The marker of an error a window's call ends with when it cannot reach the Session Host yet: the
 * Host is not running, not answering, handing over to a newer version, or the window's connection
 * or client to it closed or was replaced during the call. Waiting heals each one, and the renderer
 * tells them apart only by name, so the name must be on `SESSION_HOST_UNREACHABLE_ERROR_NAMES`.
 * The type checks that; `session-host-unreachable-names.unit.test.ts` checks that every class
 * carrying the marker is listed and that every error on a window's call path is decided.
 */
export abstract class SessionHostUnreachableError extends Error {
  abstract override readonly name: SessionHostUnreachableErrorName
}
