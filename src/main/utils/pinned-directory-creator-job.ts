/**
 * The pinned directory creator's contract (pinned-directory-creator-entry.ts): the job
 * pinned-directory-creation.ts hands it and the exit codes it ends with. It imports only
 * child-script-job.ts, so the entry stays a file of its own.
 */
import { hasStringFields } from '../child-script-job.ts'

/** The file the main build emits the creator entry to, beside the main bundle. */
export const PINNED_DIRECTORY_CREATOR_FILE_NAME = 'pinned-directory-creator-entry.js'

/** The working directory is not the one the parent pinned (`dev:ino`). */
export const PINNED_PARENT_CHANGED_EXIT_CODE = 73

export interface PinnedDirectoryCreatorJob {
  /** `dev:ino` of the parent directory, the helper's working directory. */
  readonly expectedDirectory: string
  /** The mode a new directory is created with. */
  readonly mode: number
  /** One path component to create inside the parent. */
  readonly component: string
}

export function isPinnedDirectoryCreatorJob(value: unknown): value is PinnedDirectoryCreatorJob {
  return (
    hasStringFields(value, ['expectedDirectory', 'component']) &&
    'mode' in value &&
    typeof value.mode === 'number' &&
    Number.isSafeInteger(value.mode)
  )
}
