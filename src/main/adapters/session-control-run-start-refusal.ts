import {
  DeletedPiSessionFileError,
  UnavailablePiSessionFileError,
} from '../application/pi-session-deleted-files'
import { RunStartRefused } from '../ports/session-control-run-executor'

/** A deleted or unreadable Pi session file refuses the Run (ADR 0051); anything else is a defect. */
export function refusedPiSessionFile<E>(error: E) {
  return error instanceof DeletedPiSessionFileError ||
    error instanceof UnavailablePiSessionFileError
    ? new RunStartRefused(error)
    : error
}

/** What the person sees for a failed start: the refusal's own error, with its code. */
export function shownStartFailure(error: Error) {
  return error instanceof RunStartRefused && error.cause instanceof Error ? error.cause : error
}
