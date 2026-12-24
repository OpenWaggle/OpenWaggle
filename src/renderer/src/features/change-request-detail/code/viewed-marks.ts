import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { ChangeRequestViewedFiles } from '@shared/types/change-request-hosted'

export interface ViewedMarks {
  readonly byPath: ReadonlyMap<string, boolean>
  /** The host holds more marks than it sent: a file not listed is unknown, not unviewed. */
  readonly truncated: boolean
}

/** The host's Viewed marks, or null where the host keeps none or the read has not answered. */
export function viewedMarks(
  outcome:
    | { readonly ok: true; readonly value: ChangeRequestViewedFiles }
    | ChangeRequestFailure
    | null,
) {
  if (outcome === null || !outcome.ok) return null
  const marks: ViewedMarks = {
    byPath: new Map(outcome.value.files.map((file) => [file.path, file.viewed])),
    truncated: outcome.value.truncated,
  }
  return marks
}

/** Whether one file is marked viewed; null where that is not known. */
export function viewedOf(marks: ViewedMarks | null, path: string) {
  if (marks === null) return null
  return marks.byPath.get(path) ?? (marks.truncated ? null : false)
}

export function viewedCount(marks: ViewedMarks | null) {
  return marks === null ? null : [...marks.byPath.values()].filter(Boolean).length
}
