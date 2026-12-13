import { randomUUID } from 'node:crypto'
import fs, { type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { CliError } from '../cli-error'
import { getSafeChildEnv } from '../env'
import { spawnChildScript } from '../utils/child-script-spawn'
import {
  abortValidatedChild,
  releaseValidatedChild,
  waitForChildExit,
} from '../utils/validated-child-process'
import {
  INSTALLATION_FAILED_EXIT_CODE,
  PENDING_CLEANUP_FAILED_EXIT_CODE,
  PROFILE_CREDENTIAL_INSTALLER_FILE_NAME,
  type ProfileCredentialInstallerJob,
  ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE,
  ROLLBACK_OCCUPIED_AND_PENDING_CLEANUP_FAILED_EXIT_CODE,
  ROLLBACK_RESTORED_EXIT_CODE,
} from './profile-credential-installer-job'

const filesystemConstants = process.getBuiltinModule('node:fs').constants
const OPEN_DIRECTORY_NO_FOLLOW =
  filesystemConstants.O_RDONLY |
  (filesystemConstants.O_DIRECTORY ?? 0) |
  (filesystemConstants.O_NOFOLLOW ?? 0)
/** The installer entry the main build emits beside the main bundle (profile-credential-installer-entry.ts). */
const CREDENTIAL_INSTALLER_ENTRY = path.join(__dirname, PROFILE_CREDENTIAL_INSTALLER_FILE_NAME)

export class ProfileCredentialInstallerRecoveryError extends Error {
  readonly recoveryLocations: readonly string[]

  constructor(recoveryLocations: readonly string[], options?: ErrorOptions) {
    super(
      `Credential installation did not finish. Protected installer artifacts may remain at ${recoveryLocations.join(' and ')}.`,
      options,
    )
    this.recoveryLocations = recoveryLocations
    this.name = 'ProfileCredentialInstallerRecoveryError'
  }
}

export function profileCredentialInstallerFailure(input: {
  readonly exitCode: number | null
  readonly directory: string
  readonly pendingName: string
  readonly displacedName: string
}) {
  if (input.exitCode === 0) return null
  const pendingPath = path.join(input.directory, input.pendingName)
  const displacedPath = path.join(input.directory, input.displacedName)
  if (input.exitCode === ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE) {
    return new ProfileCredentialInstallerRecoveryError([displacedPath])
  }
  if (input.exitCode === PENDING_CLEANUP_FAILED_EXIT_CODE) {
    return new ProfileCredentialInstallerRecoveryError([pendingPath])
  }
  if (input.exitCode === ROLLBACK_OCCUPIED_AND_PENDING_CLEANUP_FAILED_EXIT_CODE) {
    return new ProfileCredentialInstallerRecoveryError([pendingPath, displacedPath])
  }
  if (
    input.exitCode !== ROLLBACK_RESTORED_EXIT_CODE &&
    input.exitCode !== INSTALLATION_FAILED_EXIT_CODE
  ) {
    // A signal or unexpected exit after the validated child was released can leave
    // either artifact behind; neither outcome is safe to infer from its exit code.
    return new ProfileCredentialInstallerRecoveryError([pendingPath, displacedPath])
  }
  return new CliError('conflict', 'The credential destination changed after it was prepared.')
}

export async function installCredentialInBoundDirectory(input: {
  readonly directory: string
  readonly directoryIdentity: string
  readonly targetName: string
  readonly mode: 'create' | 'replace'
  readonly expectedIdentity?: string
  readonly expectedDigest?: string
  readonly sourceHandle: FileHandle
  readonly beforeMutation?: () => Promise<void>
  readonly beforeSpawn?: () => Promise<void>
}) {
  const pendingName = `.openwaggle-credential-${randomUUID()}.pending`
  const displacedName = `.openwaggle-credential-${randomUUID()}.displaced`
  const directoryHandle = await fs.open(input.directory, OPEN_DIRECTORY_NO_FOLLOW)
  try {
    const directoryStats = await directoryHandle.stat()
    const canonicalDirectory = await fs.realpath(input.directory)
    if (`${directoryStats.dev}:${directoryStats.ino}` !== input.directoryIdentity) {
      throw new CliError('conflict', 'The credential destination changed after it was prepared.')
    }
    await input.beforeSpawn?.()
    const child = spawnChildScript(
      CREDENTIAL_INSTALLER_ENTRY,
      {
        mode: input.mode,
        target: input.targetName,
        pending: pendingName,
        displaced: displacedName,
        expectedDirectory: input.directoryIdentity,
        expectedIdentity: input.expectedIdentity ?? 'missing',
        expectedDigest: input.expectedDigest ?? 'missing',
      } satisfies ProfileCredentialInstallerJob,
      {
        cwd: input.directory,
        env: getSafeChildEnv(),
        stdio: ['pipe', 'pipe', 'pipe', input.sourceHandle.fd],
      },
    )
    const exitCodePromise = waitForChildExit(child)
    try {
      const [currentPath, currentStats] = await Promise.all([
        fs.realpath(input.directory),
        fs.stat(input.directory),
      ])
      if (
        currentPath !== canonicalDirectory ||
        currentStats.dev !== directoryStats.dev ||
        currentStats.ino !== directoryStats.ino
      ) {
        throw new CliError('conflict', 'The credential destination changed after it was prepared.')
      }
      await releaseValidatedChild({
        child,
        label: 'profile credential installation helper',
        ...(input.beforeMutation ? { afterValidation: input.beforeMutation } : {}),
      })
    } catch (error) {
      await abortValidatedChild(child, exitCodePromise)
      throw error
    }
    let exitCode: number | null
    try {
      exitCode = await exitCodePromise
    } catch (cause) {
      throw new ProfileCredentialInstallerRecoveryError(
        [path.join(input.directory, pendingName), path.join(input.directory, displacedName)],
        { cause },
      )
    }
    const failure = profileCredentialInstallerFailure({
      exitCode,
      directory: input.directory,
      pendingName,
      displacedName,
    })
    if (failure) throw failure
  } finally {
    await directoryHandle.close()
  }
}
