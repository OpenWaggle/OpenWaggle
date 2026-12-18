import { processEntryPaths } from '../adapters/process-entries/process-entry-paths'
import { linkStatus, openPinnedDirectory } from '../adapters/protected-files/protected-files'
import { CliError } from '../cli-error'
import { getSafeChildEnv } from '../env'
import { platformPath } from '../platform/platform-services'
import { spawnChildScript } from '../adapters/process-entries/child-script-launcher'
import {
  abortValidatedChild,
  releaseValidatedChild,
  waitForChildExit,
} from '../utils/validated-child-process'
import {
  INSTALLATION_FAILED_EXIT_CODE,
  PENDING_CLEANUP_FAILED_EXIT_CODE,
  type ProfileCredentialInstallerJob,
  ROLLBACK_DESTINATION_OCCUPIED_EXIT_CODE,
  ROLLBACK_OCCUPIED_AND_PENDING_CLEANUP_FAILED_EXIT_CODE,
  ROLLBACK_RESTORED_EXIT_CODE,
} from './profile-credential-installer-job'
import { type CredentialSourceHandle, storedRealPath } from './profile-credential-owned-files'

/** The installer entry the main build emits beside the main bundle (process-entries/profile-credential-installer-entry.ts). */
const CREDENTIAL_INSTALLER_ENTRY = processEntryPaths.profileCredentialInstaller()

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
  const platform = platformPath()
  const pendingPath = platform.join(input.directory, input.pendingName)
  const displacedPath = platform.join(input.directory, input.displacedName)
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
  readonly sourceHandle: CredentialSourceHandle
  readonly beforeMutation?: () => Promise<void>
  readonly beforeSpawn?: () => Promise<void>
}) {
  const platform = platformPath()
  const pendingName = `.openwaggle-credential-${globalThis.crypto.randomUUID()}.pending`
  const displacedName = `.openwaggle-credential-${globalThis.crypto.randomUUID()}.displaced`
  const directoryHandle = await openPinnedDirectory(input.directory)
  try {
    const directoryStats = await directoryHandle.status()
    const canonicalDirectory = await storedRealPath(input.directory)
    if (`${directoryStats.device}:${directoryStats.inode}` !== input.directoryIdentity) {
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
        stdio: ['pipe', 'pipe', 'pipe', input.sourceHandle.descriptor],
      },
    )
    const exitCodePromise = waitForChildExit(child)
    try {
      const [currentPath, currentStats] = await Promise.all([
        storedRealPath(input.directory),
        linkStatus(input.directory),
      ])
      if (
        currentPath !== canonicalDirectory ||
        currentStats.device !== directoryStats.device ||
        currentStats.inode !== directoryStats.inode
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
        [
          platform.join(input.directory, pendingName),
          platform.join(input.directory, displacedName),
        ],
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
