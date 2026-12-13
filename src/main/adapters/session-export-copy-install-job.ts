/**
 * The session export copy-install helper's contract (session-export-copy-install-entry.ts): the job
 * filesystem-session-export-bound-installer.ts hands it.
 */
import { hasStringFields, isOneOf } from '../child-script-job.ts'

/** The file the main build emits the copy-install entry to, beside the main bundle. */
export const SESSION_EXPORT_COPY_INSTALL_FILE_NAME = 'session-export-copy-install-entry.js'

export const SESSION_EXPORT_INSTALL_MODES = ['create', 'overwrite'] as const

export interface SessionExportCopyInstallJob {
  readonly pendingName: string
  readonly destinationName: string
  /** `dev:ino` of the destination directory, the helper's working directory. */
  readonly expectedDirectory: string
  /** SHA-256 (hex) of the artifact on fd 3. */
  readonly expectedDigest: string
  readonly mode: (typeof SESSION_EXPORT_INSTALL_MODES)[number]
}

export function isSessionExportCopyInstallJob(
  value: unknown,
): value is SessionExportCopyInstallJob {
  return (
    hasStringFields(value, [
      'pendingName',
      'destinationName',
      'expectedDirectory',
      'expectedDigest',
    ]) &&
    'mode' in value &&
    isOneOf(value.mode, SESSION_EXPORT_INSTALL_MODES)
  )
}
