import { sha256 } from '../adapters/platform/hashing'
import { openReadDescriptor } from '../adapters/protected-files/protected-files'
import { platformPath } from '../platform/platform-services'
import { ensureDirectoryPathPinned } from '../utils/pinned-directory-creation'
import {
  installCredentialInBoundDirectory,
  ProfileCredentialInstallerRecoveryError,
} from './profile-credential-bound-installer'
import {
  ProfileCredentialCleanupError,
  ProfileCredentialCommitError,
} from './profile-credential-destination-errors'
import {
  credentialFingerprint,
  destinationMetadata,
  destinationPath,
  openUnlinkedCredentialSource,
  ownerStateRoot,
  receiptPath,
  recoverInstalledCredential,
} from './profile-credential-destination-support'
import {
  readDurableDirectoryIdentity,
  readOwnedFile,
  unlinkOwnedFile,
  writeOwnedFile,
} from './profile-credential-owned-files'
import {
  markInstalledPendingCredentials,
  preparePendingCredential,
} from './profile-credential-pending'
import {
  validateCredentialDestination,
  validateStagedCredentialDestination,
} from './profile-credential-preflight'
import {
  credentialReceiptRecord,
  isSameReceiptDirectory,
  type ObservedReceiptDirectory,
  parseCredentialReceipt,
} from './profile-credential-receipt'
import { validateProfileCredential } from './profile-credential-storage'

export {
  readProfileCredentialFile,
  readStoredProfileCredential,
  removeStoredProfileCredential,
  removeStoredProfileCredentialCopy,
} from './profile-credential-storage'

import { CliError } from '../cli-error'

export { ProfileCredentialCleanupError, ProfileCredentialCommitError }

const OWNER_DIRECTORY_MODE = 0o700

export type ProfileCredentialDestination =
  | { readonly kind: 'credential-store'; readonly stateRoot: string }
  | { readonly kind: 'file'; readonly path: string }

export interface ProfileCredentialDestinationMetadata {
  readonly kind: ProfileCredentialDestination['kind']
  readonly location: string
}

function validateCredential(credential: string) {
  validateProfileCredential(credential)
}

/**
 * The destination directory through one handle: `directoryIdentity` (`dev:ino`) pins it for the
 * installer in this process; the durable identity goes into the receipt that a later boot reads.
 */
async function readDestinationDirectoryIdentity(targetPath: string) {
  const handle = await openReadDescriptor(platformPath().dirname(targetPath))
  try {
    const stats = await handle.status()
    return {
      directoryIdentity: `${stats.device}:${stats.inode}`,
      durableDirectoryIdentity: await readDurableDirectoryIdentity(handle),
    }
  } finally {
    await handle.close()
  }
}

async function persistCredentialReceipt(input: {
  readonly receiptDirectory: string
  readonly installedReceiptPath: string
  readonly targetPath: string
  readonly selectedCredential: string
  readonly directory: ObservedReceiptDirectory
  readonly beforeReceiptMutation?: () => Promise<void>
}) {
  const path = platformPath()
  const receiptHandle = await openUnlinkedCredentialSource(
    JSON.stringify(
      credentialReceiptRecord({
        targetPath: input.targetPath,
        fingerprint: credentialFingerprint(input.selectedCredential),
        directory: input.directory.durableDirectoryIdentity,
      }),
    ),
  )
  try {
    await writeOwnedFile({
      directory: input.receiptDirectory,
      name: path.basename(input.installedReceiptPath),
      sourceHandle: receiptHandle,
      ...(input.beforeReceiptMutation ? { beforeOperation: input.beforeReceiptMutation } : {}),
    })
  } catch (error) {
    const receipt = await readOwnedFile(
      input.receiptDirectory,
      path.basename(input.installedReceiptPath),
    )
    if (!receipt.content) throw error
    const existing = parseCredentialReceipt(
      JSON.parse(receipt.content.toString('utf8')),
      input.targetPath,
    )
    if (
      !isSameReceiptDirectory(existing.directory, input.directory) ||
      existing.fingerprint !== credentialFingerprint(input.selectedCredential)
    ) {
      throw new CliError(
        'conflict',
        'A conflicting credential installation receipt already exists.',
        {
          cause: error,
        },
      )
    }
  } finally {
    await receiptHandle.close()
  }
}

interface ProfileCredentialStagingOptions {
  readonly destination: ProfileCredentialDestination
  readonly stateRoot?: string
  readonly profileName: string
  readonly credential: string
  readonly replace: boolean
  readonly stagingKey?: string
  readonly recoverAnyPending?: boolean
  /** Test-only interleaving point after the destination helper pins its cwd. */
  readonly beforeCommitMutation?: () => Promise<void>
  /** Test-only failure/interleaving point after installation and before receipt persistence. */
  readonly beforeReceiptWrite?: () => Promise<void>
  readonly beforeStagingWrite?: () => Promise<void>
  readonly beforeReceiptMutation?: () => Promise<void>
}

function markInstalledCredential(
  input: ProfileCredentialStagingOptions,
  stagingDirectory: string,
  credential: string,
) {
  return markInstalledPendingCredentials({
    destination: input.destination,
    profileName: input.profileName,
    stagingDirectory,
    credential,
  })
}

async function recoverCommittedCredential(input: {
  readonly staging: ProfileCredentialStagingOptions
  readonly stagingDirectory: string
  readonly targetPath: string
  readonly receiptPath: string
}) {
  if (!input.staging.stagingKey) return
  const credential = await recoverInstalledCredential({
    destination: input.staging.destination,
    profileName: input.staging.profileName,
    targetPath: input.targetPath,
    receiptPath: input.receiptPath,
  })
  if (credential) await markInstalledCredential(input.staging, input.stagingDirectory, credential)
  return credential
}

function credentialCommitFailure(cause: unknown, temporaryPath: string) {
  const additionalRecoveryLocations =
    cause instanceof ProfileCredentialInstallerRecoveryError ? cause.recoveryLocations : []
  return new ProfileCredentialCommitError(
    `Credential installation did not finish. The protected credential remains recoverable at ${temporaryPath}.` +
      (additionalRecoveryLocations.length > 0
        ? ` Protected installer artifacts may also remain at ${additionalRecoveryLocations.join(' and ')}.`
        : ''),
    temporaryPath,
    { cause },
    additionalRecoveryLocations,
  )
}

export async function stageProfileCredential(input: ProfileCredentialStagingOptions) {
  const path = platformPath()
  validateCredential(input.credential)
  const targetPath = destinationPath(input.destination, input.profileName)
  const stateRoot = ownerStateRoot(input.destination, input.stateRoot)
  await ensureDirectoryPathPinned({
    targetDirectory: path.dirname(targetPath),
    mode: OWNER_DIRECTORY_MODE,
  })
  const destinationDirectory = await readDestinationDirectoryIdentity(targetPath)
  const stagingIdentity = input.stagingKey
    ? sha256(input.stagingKey, 'hex')
    : globalThis.crypto.randomUUID()
  const installedReceiptPath = receiptPath(stateRoot, input.profileName, stagingIdentity)
  const receiptDirectory = path.dirname(installedReceiptPath)
  await ensureDirectoryPathPinned({
    targetDirectory: receiptDirectory,
    mode: OWNER_DIRECTORY_MODE,
  })
  const stagingDirectory = path.join(stateRoot, 'profile-credential-staging')
  await ensureDirectoryPathPinned({ targetDirectory: stagingDirectory, mode: OWNER_DIRECTORY_MODE })
  const installedCredential = await recoverCommittedCredential({
    staging: input,
    stagingDirectory,
    targetPath,
    receiptPath: installedReceiptPath,
  })
  if (installedCredential) {
    return {
      credential: installedCredential,
      metadata: destinationMetadata(input.destination, input.profileName, targetPath),
      recoveryLocation: targetPath,
      recoveredPending: false,
      commit: async () => undefined,
      discard: async () => undefined,
    }
  }
  const { destination, profileName, replace } = input
  const preflight = { destination, profileName, targetPath, replace }
  const pending = await preparePendingCredential({
    destination: input.destination,
    profileName: input.profileName,
    credential: input.credential,
    stagingIdentity,
    stagingDirectory,
    beforeCreate: async () => {
      await validateCredentialDestination({ ...preflight, selectedCredential: input.credential })
    },
    ...(input.recoverAnyPending ? { recoverAnyPending: true } : {}),
    ...(input.beforeStagingWrite ? { beforeStagingWrite: input.beforeStagingWrite } : {}),
  })
  const temporaryPath = path.join(stagingDirectory, pending.temporaryName)
  const { stagedDestinationIdentity, alreadyInstalled } = await validateStagedCredentialDestination(
    {
      ...preflight,
      selectedCredential: pending.selectedCredential,
      stagingDirectory,
      temporaryName: pending.temporaryName,
    },
  )
  return {
    credential: pending.selectedCredential,
    metadata: destinationMetadata(input.destination, input.profileName, targetPath),
    recoveryLocation: temporaryPath,
    recoveredPending: pending.recoveredPending,
    commit: async () => {
      const sourceHandle = await openUnlinkedCredentialSource(pending.stagedContent)
      try {
        if (!alreadyInstalled) {
          await installCredentialInBoundDirectory({
            directory: path.dirname(targetPath),
            directoryIdentity: destinationDirectory.directoryIdentity,
            targetName: path.basename(targetPath),
            mode: stagedDestinationIdentity ? 'replace' : 'create',
            ...(stagedDestinationIdentity
              ? {
                  expectedIdentity: `${stagedDestinationIdentity.device}:${stagedDestinationIdentity.inode}`,
                  expectedDigest: stagedDestinationIdentity.contentHash,
                }
              : {}),
            sourceHandle,
            ...(input.beforeCommitMutation ? { beforeMutation: input.beforeCommitMutation } : {}),
          })
        }
        await markInstalledCredential(input, stagingDirectory, pending.selectedCredential)
        await input.beforeReceiptWrite?.()
        await persistCredentialReceipt({
          receiptDirectory,
          installedReceiptPath,
          targetPath,
          selectedCredential: pending.selectedCredential,
          directory: destinationDirectory,
          ...(input.beforeReceiptMutation
            ? { beforeReceiptMutation: input.beforeReceiptMutation }
            : {}),
        })
        await unlinkOwnedFile(stagingDirectory, pending.temporaryName, pending.pendingIdentity)
      } catch (cause) {
        throw credentialCommitFailure(cause, temporaryPath)
      } finally {
        await sourceHandle.close()
      }
    },
    discard: async () => {
      try {
        await unlinkOwnedFile(stagingDirectory, pending.temporaryName, pending.pendingIdentity)
      } catch (cause) {
        throw new ProfileCredentialCleanupError(temporaryPath, { cause })
      }
    },
  }
}
