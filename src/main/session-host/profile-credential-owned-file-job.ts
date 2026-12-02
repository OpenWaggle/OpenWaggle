/**
 * The profile credential owned-file helper's contract (profile-credential-owned-file-entry.ts): the
 * job profile-credential-owned-files.ts hands it and the exit code of a missing file.
 */
import { hasStringFields, isOneOf } from '../child-script-job.ts'

/** The file the main build emits the owned-file entry to, beside the main bundle. */
export const PROFILE_CREDENTIAL_OWNED_FILE_NAME = 'profile-credential-owned-file-entry.js'

/** The named file (or the directory) does not exist. */
export const OWNED_FILE_MISSING_EXIT_CODE = 44

export const OWNED_FILE_OPERATIONS = ['read', 'write', 'unlink', 'list'] as const
export type OwnedFileOperation = (typeof OWNED_FILE_OPERATIONS)[number]

export interface OwnedFileJob {
  readonly operation: OwnedFileOperation
  /** The file's name in the working directory; `unused` for a list. */
  readonly name: string
  /** `dev:ino` of the protected directory, the helper's working directory. */
  readonly expectedDirectory: string
  /** What a listed name starts and ends with. */
  readonly prefix: string
  readonly suffix: string
  /** `dev:ino:sha256` of the file an unlink removes; `missing` otherwise. */
  readonly expectedIdentity: string
  /** Where an unlink moves the file before checking it; `unused` otherwise. */
  readonly displaced: string
}

export function isOwnedFileJob(value: unknown): value is OwnedFileJob {
  return (
    hasStringFields(value, [
      'name',
      'expectedDirectory',
      'prefix',
      'suffix',
      'expectedIdentity',
      'displaced',
    ]) &&
    'operation' in value &&
    isOneOf(value.operation, OWNED_FILE_OPERATIONS)
  )
}
