import { isPlatformError } from 'effect/PlatformError'
import { failureCode } from '../../../platform/platform-file-errors'

/**
 * A filesystem error's `code` for a log line, or `unknown` when it has none. A platform error
 * logs the code of the system error under it, or its reason (`NotFound`, `PermissionDenied`).
 */
export function loggedErrorCode(error: unknown) {
  const code = failureCode(error)
  if (code !== undefined) return code
  const result: string = isPlatformError(error) ? error.reason._tag : 'unknown'
  return result
}
