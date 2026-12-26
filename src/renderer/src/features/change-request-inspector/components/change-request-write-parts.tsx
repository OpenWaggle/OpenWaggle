import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'

/* What the Conversation and Checks writes share: how a result reads, and how its failure shows. */

/**
 * The sentence to show beside the control that asked, or null: a write that went through, or one
 * the person cancelled in the confirmation, says nothing.
 */
export function writeFailureMessage(result: ChangeRequestWriteResult) {
  if (result.status === 'done' || result.status === 'cancelled') return null
  return result.message
}

/** A refused or failed write's sentence, announced at once and tied to its control by `id`. */
export function WriteError({ id, message }: { readonly id?: string; readonly message: string }) {
  return (
    <p id={id} role="alert" className="text-xs text-error-text">
      {message}
    </p>
  )
}

/** The filled accent of a form's one action (Comment, Reply, Save). */
export const FILLED_ACTION_CLASS =
  'inline-flex h-7 items-center gap-1.5 rounded-md bg-accent-fill px-2.5 text-xs font-medium text-on-accent transition-colors hover:brightness-110 aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

/** A text control that waits for its write keeps focus: it says so instead of being disabled. */
export const PENDING_CONTROL_CLASS = 'aria-disabled:cursor-progress aria-disabled:opacity-60'
