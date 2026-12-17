import { sha256 } from '../adapters/platform/hashing'
import { temporaryDirectory } from '../adapters/platform/platform-info'
import { openReadDescriptor } from '../adapters/protected-files/protected-files'
import { CliError } from '../cli-error'
import { hostSecretSealing } from '../adapters/secrets/host-secret-sealing'
import { platformPath } from '../platform/platform-services'
import type {
  ProfileCredentialDestination,
  ProfileCredentialDestinationMetadata,
} from './profile-credential-destination'
import { credentialDestinationIdentity } from './profile-credential-destination-identity'
import { readOwnedFile } from './profile-credential-owned-files'
import { isSameReceiptDirectory, parseCredentialReceipt } from './profile-credential-receipt'
import {
  profileCredentialSealedItem,
  storedProfileCredentialPath,
  validateProfileCredential,
} from './profile-credential-storage'
import { withFileSystem } from '../platform/platform-file-errors'

const OWNER_FILE_MODE = 0o600

export function destinationPath(destination: ProfileCredentialDestination, profileName: string) {
  return destination.kind === 'file'
    ? platformPath().resolve(destination.path)
    : storedProfileCredentialPath(destination.stateRoot, profileName)
}

export function destinationMetadata(
  destination: ProfileCredentialDestination,
  profileName: string,
  targetPath: string,
) {
  const metadata: ProfileCredentialDestinationMetadata = {
    kind: destination.kind,
    location:
      destination.kind === 'credential-store'
        ? `OpenWaggle credential store (${profileName})`
        : targetPath,
  }
  return metadata
}

/** The credential store's sealing: the Host's key of its state root (ADR 0090). */
async function availableCredentialStore(stateRoot: string) {
  const sealing = hostSecretSealing(stateRoot)
  if (!(await sealing.isAsyncEncryptionAvailable())) {
    throw new Error('The platform credential store is unavailable on this machine.')
  }
  return sealing
}

/** `profileName`'s credential as its destination keeps it: sealed for the profile in the store. */
export async function credentialContent(
  destination: ProfileCredentialDestination,
  profileName: string,
  credential: string,
) {
  if (destination.kind === 'file') return Buffer.from(`${credential}\n`, 'utf8')
  const sealing = await availableCredentialStore(destination.stateRoot)
  return sealing.seal(profileCredentialSealedItem(profileName), credential)
}

/** `profileName`'s credential from what its destination keeps; refuses another profile's. */
export async function decodeCredentialContent(
  destination: ProfileCredentialDestination,
  profileName: string,
  content: Buffer,
) {
  if (destination.kind === 'file') return content.toString('utf8').trim()
  const sealing = await availableCredentialStore(destination.stateRoot)
  return sealing.open(profileCredentialSealedItem(profileName), content)
}

export function credentialFingerprint(credential: string) {
  return sha256(credential, 'base64url')
}

export function ownerStateRoot(destination: ProfileCredentialDestination, stateRoot?: string) {
  if (destination.kind === 'credential-store') return destination.stateRoot
  if (!stateRoot) {
    throw new Error('A trusted OpenWaggle state root is required for file credentials.')
  }
  return stateRoot
}

export function receiptPath(stateRoot: string, profileName: string, stagingIdentity: string) {
  const profileIdentity = sha256(profileName, 'hex')
  return platformPath().join(
    stateRoot,
    'profile-credential-receipts',
    `${profileIdentity}.${stagingIdentity}.json`,
  )
}

export async function recoverInstalledCredential(input: {
  readonly destination: ProfileCredentialDestination
  readonly profileName: string
  readonly targetPath: string
  readonly receiptPath: string
}) {
  const path = platformPath()
  const receiptFile = await readOwnedFile(
    path.dirname(input.receiptPath),
    path.basename(input.receiptPath),
  )
  if (!receiptFile.content) return undefined
  const receipt = parseCredentialReceipt(
    JSON.parse(receiptFile.content.toString('utf8')),
    input.targetPath,
  )
  const targetFile = await readOwnedFile(
    path.dirname(input.targetPath),
    path.basename(input.targetPath),
  )
  if (!targetFile.content) return undefined
  if (!isSameReceiptDirectory(receipt.directory, targetFile)) {
    throw new Error('The credential destination directory changed after installation.')
  }
  const credential = await decodeCredentialContent(
    input.destination,
    input.profileName,
    targetFile.content,
  )
  validateProfileCredential(credential)
  if (credentialFingerprint(credential) !== receipt.fingerprint) {
    throw new CliError(
      'conflict',
      'The credential destination changed after this idempotent operation.',
    )
  }
  return credential
}

/**
 * A read descriptor on `content` whose file is already removed, for a helper process to read as
 * its fourth stdio; close it when done.
 */
export async function openUnlinkedCredentialSource(content: string | Uint8Array) {
  const sourcePath = platformPath().join(
    temporaryDirectory(),
    `.openwaggle-credential-${globalThis.crypto.randomUUID()}.source`,
  )
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
  await withFileSystem((fs) =>
    fs.writeFile(sourcePath, bytes, { mode: OWNER_FILE_MODE, flag: 'wx' }),
  )
  const handle = await openReadDescriptor(sourcePath)
  try {
    await withFileSystem((fs) => fs.remove(sourcePath))
    return handle
  } catch (error) {
    await handle.close()
    throw error
  }
}

export async function assertReplaceable(targetPath: string, replace: boolean) {
  try {
    const stats = await withFileSystem((fs) => fs.lstat(targetPath))
    if (stats.type === 'SymbolicLink') {
      throw new Error('Credential destination cannot be a symbolic link.')
    }
    if (stats.type !== 'File') throw new Error('Credential destination is not a regular file.')
    if (!replace) {
      throw new CliError(
        'conflict',
        'Credential destination already exists. Use --replace to update it.',
      )
    }
    return await credentialDestinationIdentity(targetPath)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}
