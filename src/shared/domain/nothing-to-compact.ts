import { uncheckedFields } from '@shared/utils/object-shape'
import { sessionHostRefusal } from './session-host-refusals'

/** What Pi says when a Session is too small to compact. */
export const NOTHING_TO_COMPACT_MESSAGE = 'Nothing to compact (session too small)'

const NOTHING_TO_COMPACT = sessionHostRefusal('nothing_to_compact')
const MAX_CAUSE_DEPTH = 4

/**
 * A manual compaction of a Session too small to compact. It is an expected outcome, not a
 * failure: the Session Host refuses it with its own code (kind `conflict`), and the desktop window
 * answers it as an outcome instead of a failed IPC call that is logged as an error.
 */
export class NothingToCompactError extends Error {
  readonly code = NOTHING_TO_COMPACT.code

  constructor() {
    super(NOTHING_TO_COMPACT_MESSAGE)
    this.name = 'NothingToCompactError'
  }
}

/** Pi's own refusal, as `AgentSession.compact` throws it, as the coded error. */
export function asNothingToCompact(error: unknown) {
  return error instanceof Error && error.message === NOTHING_TO_COMPACT_MESSAGE
    ? new NothingToCompactError()
    : error
}

/**
 * Whether a failure, or one of its causes, is that refusal. Across the Session Host's socket it
 * arrives as a client error with the same code.
 */
export function isNothingToCompact(failure: unknown, depth = 0): boolean {
  if (typeof failure !== 'object' || failure === null || depth > MAX_CAUSE_DEPTH) return false
  const { code, cause } = uncheckedFields<{ readonly code: unknown; readonly cause: unknown }>(
    failure,
  )
  return code === NOTHING_TO_COMPACT.code || isNothingToCompact(cause, depth + 1)
}
