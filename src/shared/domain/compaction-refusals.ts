import { uncheckedFields } from '@shared/utils/object-shape'
import { sessionHostRefusal } from './session-host-refusals'

/** What Pi says when a Session is too small to compact. */
export const NOTHING_TO_COMPACT_MESSAGE = 'Nothing to compact (session too small)'

/** What Pi says when the Session's last entry is already a compaction. */
export const ALREADY_COMPACTED_MESSAGE = 'Already compacted'

/**
 * The manual compactions Pi refuses because there is nothing new to compact. They are expected
 * outcomes, not failures: the Session Host refuses each with its own code (kind `conflict`), and
 * the desktop window answers it as an outcome with Pi's sentence instead of a failed IPC call,
 * which Electron logs as an error.
 */
const COMPACTION_REFUSALS = [
  {
    ...sessionHostRefusal('nothing_to_compact'),
    status: 'nothing-to-compact',
    message: NOTHING_TO_COMPACT_MESSAGE,
  },
  {
    ...sessionHostRefusal('already_compacted'),
    status: 'already-compacted',
    message: ALREADY_COMPACTED_MESSAGE,
  },
] as const

type CompactionRefusal = (typeof COMPACTION_REFUSALS)[number]

const MAX_CAUSE_DEPTH = 4

/** A manual compaction Pi refused, with the refusal's code. */
export class CompactionRefusedError extends Error {
  readonly code: CompactionRefusal['code']

  constructor(refusal: CompactionRefusal) {
    super(refusal.message)
    this.name = 'CompactionRefusedError'
    this.code = refusal.code
  }
}

/** OpenWaggle's own refusal for a Session that never ran, as Pi words it. */
export function nothingToCompactError() {
  const [nothingToCompact] = COMPACTION_REFUSALS
  return new CompactionRefusedError(nothingToCompact)
}

/** One of Pi's refusals, as `AgentSession.compact` throws it, as the coded error. */
export function asCompactionRefusal(error: unknown) {
  if (!(error instanceof Error)) return error
  const refusal = COMPACTION_REFUSALS.find((candidate) => candidate.message === error.message)
  return refusal ? new CompactionRefusedError(refusal) : error
}

/**
 * The outcome a failure, or one of its causes, stands for, when it is one of those refusals.
 * Across the Session Host's socket it arrives as a client error with the same code.
 */
export function compactionRefusalOutcome(
  failure: unknown,
  depth = 0,
): { readonly status: CompactionRefusal['status']; readonly message: string } | undefined {
  if (typeof failure !== 'object' || failure === null || depth > MAX_CAUSE_DEPTH) return undefined
  const { code, cause } = uncheckedFields<{ readonly code: unknown; readonly cause: unknown }>(
    failure,
  )
  const refusal = COMPACTION_REFUSALS.find((candidate) => candidate.code === code)
  if (refusal) return { status: refusal.status, message: refusal.message }
  return compactionRefusalOutcome(cause, depth + 1)
}
