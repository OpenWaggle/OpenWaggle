import { isEnoent } from '@shared/utils/node-error'
import { sha256 } from '../adapters/platform/hashing'
import {
  linkStatus,
  openGuardedFile,
  type ProtectedFileHandle,
  type ProtectedFileStatus,
} from '../adapters/protected-files/protected-files'
import { CliError } from '../cli-error'
import { HOST_SEALED_FILE_NAMES } from '../adapters/secrets/host-sealed-files'
import { type HostSealedItem, hostSecretSealing } from '../adapters/secrets/host-secret-sealing'
import { platformPath } from '../platform/platform-services'
import { withFileSystem } from '../platform/platform-file-errors'

const PROFILE_CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{43}$/
export const PROFILE_CREDENTIAL_FILE_MAX_BYTES = 1024
const PROFILE_CREDENTIAL_FILE_SENTINEL_BYTES = 1

function sameCredentialFile(left: ProtectedFileStatus, right: ProtectedFileStatus) {
  return left.device === right.device && left.inode === right.inode
}

function sameCredentialFileVersion(left: ProtectedFileStatus, right: ProtectedFileStatus) {
  return (
    sameCredentialFile(left, right) &&
    left.size === right.size &&
    left.modifiedMs === right.modifiedMs &&
    left.changedMs === right.changedMs
  )
}

function assertCredentialFile(stats: ProtectedFileStatus) {
  if (stats.kind !== 'file') throw new Error('Profile credential input must be a regular file.')
  if (stats.size > PROFILE_CREDENTIAL_FILE_MAX_BYTES) {
    throw new Error('Profile credential input exceeds the 1 KiB size limit.')
  }
}

async function readBoundedCredentialFile(handle: ProtectedFileHandle) {
  const bytes = new Uint8Array(
    PROFILE_CREDENTIAL_FILE_MAX_BYTES + PROFILE_CREDENTIAL_FILE_SENTINEL_BYTES,
  )
  let bytesRead = 0
  while (bytesRead < bytes.byteLength) {
    const read = await handle.read(bytes, bytesRead, bytes.byteLength - bytesRead, bytesRead)
    if (read === 0) break
    bytesRead += read
  }
  return { bytes, bytesRead }
}

export function validateProfileCredential(credential: string) {
  if (!PROFILE_CREDENTIAL_PATTERN.test(credential)) {
    throw new Error('Restricted profile credential has an invalid encoding.')
  }
}

/** The folder of the Host state root that holds the stored profile credentials. */
export const PROFILE_CREDENTIALS_DIRECTORY_NAME = 'profile-credentials'

/** What a stored credential is sealed for: its profile's identity, the SHA-256 of its name. */
export function profileCredentialSealedItem(profileName: string) {
  const item: HostSealedItem = { store: 'profile-credential', name: sha256(profileName, 'hex') }
  return item
}

/** A stored credential's file, sealed with the Host's key of `stateRoot` (ADR 0090). */
export function storedProfileCredentialPath(stateRoot: string, profileName: string) {
  const identity = profileCredentialSealedItem(profileName).name
  return platformPath().join(
    stateRoot,
    PROFILE_CREDENTIALS_DIRECTORY_NAME,
    `${identity}${HOST_SEALED_FILE_NAMES.profileCredentialExtension}`,
  )
}

export async function readStoredProfileCredential(input: {
  readonly stateRoot: string
  readonly profileName: string
}) {
  const credentialPath = storedProfileCredentialPath(input.stateRoot, input.profileName)
  const encrypted = await withFileSystem((fs) => fs.readFile(credentialPath)).catch(
    (cause: unknown) => {
      if (!isEnoent(cause)) throw cause
      throw new CliError(
        'authentication',
        `No stored credential for access profile ${JSON.stringify(input.profileName)}. Create or rotate the profile with --credential-store, or pass its credential with --profile-credential-file <path>.`,
        { cause },
      )
    },
  )
  const sealing = hostSecretSealing(input.stateRoot)
  if (!(await sealing.isAsyncEncryptionAvailable())) {
    throw new Error('The platform credential store is unavailable on this machine.')
  }
  // The sealing takes a Buffer, not a plain Uint8Array.
  const sealed = Buffer.from(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength)
  const credential = await sealing.open(profileCredentialSealedItem(input.profileName), sealed)
  validateProfileCredential(credential)
  return credential
}

export async function readProfileCredentialFile(filePath: string) {
  const candidate = platformPath().resolve(filePath)
  const pathStats = await linkStatus(candidate)
  assertCredentialFile(pathStats)
  const handle = await openGuardedFile(candidate)
  try {
    const openedStats = await handle.status()
    assertCredentialFile(openedStats)
    if (!sameCredentialFileVersion(pathStats, openedStats)) {
      throw new Error('Profile credential input changed while it was being opened.')
    }
    const { bytes, bytesRead } = await readBoundedCredentialFile(handle)
    const [finalStats, finalPathStats] = await Promise.all([handle.status(), linkStatus(candidate)])
    if (
      bytesRead > PROFILE_CREDENTIAL_FILE_MAX_BYTES ||
      finalStats.size > PROFILE_CREDENTIAL_FILE_MAX_BYTES
    ) {
      throw new Error('Profile credential input exceeds the 1 KiB size limit.')
    }
    if (
      bytesRead !== openedStats.size ||
      !sameCredentialFileVersion(openedStats, finalStats) ||
      !sameCredentialFileVersion(openedStats, finalPathStats)
    ) {
      throw new Error('Profile credential input changed while it was being read.')
    }
    const credential = new TextDecoder().decode(bytes.subarray(0, bytesRead)).trim()
    validateProfileCredential(credential)
    return credential
  } finally {
    await handle.close()
  }
}

function ignoreMissingCredentialFile(error: unknown) {
  if (!isEnoent(error)) throw error
}

/** Removes one file; a missing file rejects with ENOENT, as `unlink` did. */
const removeFile = (target: string) => withFileSystem((fs) => fs.remove(target))

function removeProfileEntries(directory: string, profileIdentity: string, suffix = '') {
  const path = platformPath()
  return withFileSystem((fs) => fs.readDirectory(directory))
    .then((entries) =>
      Promise.all(
        entries
          .filter((entry) => entry.startsWith(`${profileIdentity}.`) && entry.endsWith(suffix))
          .map((entry) =>
            removeFile(path.join(directory, entry)).catch(ignoreMissingCredentialFile),
          ),
      ),
    )
    .catch(ignoreMissingCredentialFile)
}

/**
 * Removes what a revoked profile leaves on this machine: its stored credential, its installation
 * receipts, and the `.consumed` markers of its staged credentials (#351). A `.pending` credential
 * stays: it is a recovery artifact the user may still need.
 */
export function removeStoredProfileCredential(input: {
  readonly stateRoot: string
  readonly profileName: string
}) {
  const path = platformPath()
  const profileIdentity = sha256(input.profileName, 'hex')
  return Promise.all([
    removeStoredProfileCredentialCopy(input),
    removeProfileEntries(
      path.join(input.stateRoot, 'profile-credential-receipts'),
      profileIdentity,
    ),
    removeProfileEntries(
      path.join(input.stateRoot, 'profile-credential-staging'),
      profileIdentity,
      '.consumed',
    ),
  ]).then(() => undefined)
}

/**
 * Removes only the credential-store copy, as when a rotation moved the profile's credential to a
 * file: the old copy would otherwise stay the default for `--profile` and fail (#351).
 */
export function removeStoredProfileCredentialCopy(input: {
  readonly stateRoot: string
  readonly profileName: string
}) {
  return removeFile(storedProfileCredentialPath(input.stateRoot, input.profileName)).catch(
    ignoreMissingCredentialFile,
  )
}
