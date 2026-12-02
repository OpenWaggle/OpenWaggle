/**
 * The profile credential installer's contract (profile-credential-installer-entry.ts): the job
 * profile-credential-bound-installer.ts hands it and the exit codes it reports outcomes with.
 */
import { hasStringFields, isOneOf } from '../child-script-job.ts'

/** The file the main build emits the installer entry to, beside the main bundle. */
export const PROFILE_CREDENTIAL_INSTALLER_FILE_NAME = 'profile-credential-installer-entry.js'

export const UNBOUND_DIRECTORY_EXIT_CODE = 73
/** The displaced credential was not the authorized one and is back in place. */
export const ROLLBACK_RESTORED_EXIT_CODE = 74
export const INSTALLATION_FAILED_EXIT_CODE = 75
/** The original could not be put back: the destination is occupied, or the rollback failed. */
export const ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE = 77
export const PENDING_CLEANUP_FAILED_EXIT_CODE = 78
export const ROLLBACK_OCCUPIED_AND_PENDING_CLEANUP_FAILED_EXIT_CODE = 79

export const PROFILE_CREDENTIAL_INSTALL_MODES = ['create', 'replace', 'remove'] as const

export interface ProfileCredentialInstallerJob {
  readonly mode: (typeof PROFILE_CREDENTIAL_INSTALL_MODES)[number]
  /** The credential's file name in the working directory. */
  readonly target: string
  readonly pending: string
  readonly displaced: string
  /** `dev:ino` of the credential directory, the helper's working directory. */
  readonly expectedDirectory: string
  /** `dev:ino` of the credential being replaced; `missing` for a create. */
  readonly expectedIdentity: string
  /** SHA-256 (base64url) of the credential being replaced; `missing` for a create. */
  readonly expectedDigest: string
}

export function isProfileCredentialInstallerJob(
  value: unknown,
): value is ProfileCredentialInstallerJob {
  return (
    hasStringFields(value, [
      'target',
      'pending',
      'displaced',
      'expectedDirectory',
      'expectedIdentity',
      'expectedDigest',
    ]) &&
    'mode' in value &&
    isOneOf(value.mode, PROFILE_CREDENTIAL_INSTALL_MODES)
  )
}
