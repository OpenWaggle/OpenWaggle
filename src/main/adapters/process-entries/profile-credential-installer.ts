/**
 * What the profile credential installer (profile-credential-installer-entry.ts) does once the
 * parent released it, in a directory it already checked: install the pending credential, or put
 * the original back when anything fails. It takes its filesystem as an argument so the rollback
 * paths a real filesystem rarely reaches can be tested in process.
 */
import crypto from 'node:crypto'
import {
  INSTALLATION_FAILED_EXIT_CODE,
  PENDING_CLEANUP_FAILED_EXIT_CODE,
  type ProfileCredentialInstallerJob,
  ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE,
  ROLLBACK_OCCUPIED_AND_PENDING_CLEANUP_FAILED_EXIT_CODE,
  ROLLBACK_RESTORED_EXIT_CODE,
} from '../../session-host/profile-credential-installer-job.ts'

const SOURCE_DESCRIPTOR = 3
const PENDING_MODE = 0o600

interface FileIdentity {
  readonly dev: number
  readonly ino: number
}

/** The part of `node:fs` the installer uses. */
export interface CredentialInstallerFiles {
  readonly lstatSync: (name: string) => FileIdentity & { isFile(): boolean }
  readonly readFileSync: (file: string | number) => Buffer
  readonly writeFileSync: (
    name: string,
    content: Buffer,
    options: { readonly flag: string; readonly mode: number },
  ) => void
  readonly linkSync: (existing: string, created: string) => void
  readonly unlinkSync: (name: string) => void
  readonly renameSync: (from: string, to: string) => void
  readonly existsSync: (name: string) => boolean
}

export function credentialIdentity(stats: FileIdentity) {
  return `${String(stats.dev)}:${String(stats.ino)}`
}

function errorCode(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** The exit code once a pending file that could not be removed is added to `exitCode`. */
function withPendingLeft(exitCode: number | undefined) {
  return exitCode === ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE
    ? ROLLBACK_OCCUPIED_AND_PENDING_CLEANUP_FAILED_EXIT_CODE
    : PENDING_CLEANUP_FAILED_EXIT_CODE
}

class CredentialInstallation {
  private readonly job: ProfileCredentialInstallerJob
  private readonly files: CredentialInstallerFiles
  private readonly writeDiagnostic: (text: string) => void

  constructor(
    job: ProfileCredentialInstallerJob,
    files: CredentialInstallerFiles,
    writeDiagnostic: (text: string) => void,
  ) {
    this.job = job
    this.files = files
    this.writeDiagnostic = writeDiagnostic
  }

  /** Removes the pending file; true when it is still there. */
  cleanupPending() {
    try {
      this.files.unlinkSync(this.job.pending)
      return false
    } catch (cleanupError) {
      if (errorCode(cleanupError) === 'ENOENT') return false
      this.writeDiagnostic(` Pending credential cleanup failed: ${message(cleanupError)}`)
      return true
    }
  }

  /** Puts the displaced original back at the target, or says the target is occupied. */
  restoreDisplaced() {
    if (this.files.existsSync(this.job.target)) return ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE
    this.files.linkSync(this.job.displaced, this.job.target)
    this.files.unlinkSync(this.job.displaced)
    return undefined
  }

  install() {
    const { files, job } = this
    if (job.mode !== 'remove') {
      const content = files.readFileSync(SOURCE_DESCRIPTOR)
      files.writeFileSync(job.pending, content, { flag: 'wx', mode: PENDING_MODE })
    }
    if (job.mode === 'create') {
      files.linkSync(job.pending, job.target)
      files.unlinkSync(job.pending)
      return undefined
    }
    files.renameSync(job.target, job.displaced)
    const displacedStats = files.lstatSync(job.displaced)
    const digest = displacedStats.isFile()
      ? crypto.createHash('sha256').update(files.readFileSync(job.displaced)).digest('base64url')
      : 'not-a-file'
    if (
      credentialIdentity(displacedStats) !== job.expectedIdentity ||
      digest !== job.expectedDigest
    ) {
      const exitCode = this.restoreDisplaced() ?? ROLLBACK_RESTORED_EXIT_CODE
      return this.cleanupPending() ? withPendingLeft(exitCode) : exitCode
    }
    if (job.mode === 'replace') {
      files.linkSync(job.pending, job.target)
      files.unlinkSync(job.pending)
    }
    files.unlinkSync(job.displaced)
    return undefined
  }

  /** Whether the displaced original is still there; it is only missing before the rename. */
  displacedPresent() {
    try {
      this.files.lstatSync(this.job.displaced)
      return true
    } catch (lookupError) {
      if (errorCode(lookupError) !== 'ENOENT') throw lookupError
      return false
    }
  }

  /** After a failure: the original back in place when it was moved, and the pending file gone. */
  recover(error: unknown) {
    let exitCode: number | undefined
    try {
      if (this.displacedPresent()) exitCode = this.restoreDisplaced()
    } catch (rollbackError) {
      exitCode = ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE
      this.writeDiagnostic(` Credential rollback failed: ${message(rollbackError)}`)
    }
    const pendingCleanupFailed = this.cleanupPending()
    this.writeDiagnostic(message(error))
    if (pendingCleanupFailed) return withPendingLeft(exitCode)
    return exitCode === ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE
      ? exitCode
      : INSTALLATION_FAILED_EXIT_CODE
  }
}

/**
 * Installs the credential `job` names, writing diagnostics through `writeDiagnostic`. Returns the
 * exit code of a failure (profile-credential-installer-job.ts), or undefined when it succeeded.
 */
export function installCredential(
  job: ProfileCredentialInstallerJob,
  files: CredentialInstallerFiles,
  writeDiagnostic: (text: string) => void,
) {
  const installation = new CredentialInstallation(job, files, writeDiagnostic)
  try {
    return installation.install()
  } catch (error) {
    return installation.recover(error)
  }
}
