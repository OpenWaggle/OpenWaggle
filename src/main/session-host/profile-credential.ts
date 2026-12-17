import { isLocalSessionProfileCredential } from '@shared/types/local-session-profile'
import { constantTimeEqual } from '../adapters/platform/hashing'
import { scryptKey } from '../adapters/platform/key-derivation'
import { randomBytes, randomToken } from '../adapters/platform/random'

const PROFILE_CREDENTIAL_BYTES = 32
const PROFILE_SALT_BYTES = 16
const PROFILE_DERIVED_KEY_BYTES = 32
const SCRYPT_COST = 32_768
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELIZATION = 1
const SCRYPT_MAX_MEMORY_BYTES = 64 * 1024 * 1024
const VERIFIER_PREFIX = 'scrypt-v1'

export interface ProfileCredentialServerChallenge {
  readonly kind: 'scrypt-v1'
  readonly salt: string
}

function deriveCredential(credential: string, salt: Uint8Array) {
  return scryptKey(credential, salt, PROFILE_DERIVED_KEY_BYTES, {
    cost: SCRYPT_COST,
    blockSize: SCRYPT_BLOCK_SIZE,
    parallelization: SCRYPT_PARALLELIZATION,
    maxMemoryBytes: SCRYPT_MAX_MEMORY_BYTES,
  })
}

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')

export function generateProfileCredential() {
  return randomToken(PROFILE_CREDENTIAL_BYTES)
}

export async function createProfileCredentialVerifier(credential: string) {
  if (!isLocalSessionProfileCredential(credential)) {
    throw new Error('Profile credentials must be 43-character base64url values.')
  }
  const salt = randomBytes(PROFILE_SALT_BYTES)
  const derived = await deriveCredential(credential, salt)
  return [
    VERIFIER_PREFIX,
    SCRYPT_COST,
    SCRYPT_BLOCK_SIZE,
    SCRYPT_PARALLELIZATION,
    base64url(salt),
    base64url(derived),
  ].join('$')
}

function parseProfileCredentialVerifier(verifier: string) {
  const [prefix, cost, blockSize, parallelization, encodedSalt, encodedExpected, extra] =
    verifier.split('$')
  if (
    prefix !== VERIFIER_PREFIX ||
    cost !== String(SCRYPT_COST) ||
    blockSize !== String(SCRYPT_BLOCK_SIZE) ||
    parallelization !== String(SCRYPT_PARALLELIZATION) ||
    !encodedSalt ||
    !encodedExpected ||
    extra !== undefined
  ) {
    return null
  }
  try {
    const salt = Buffer.from(encodedSalt, 'base64url')
    const derivedKey = Buffer.from(encodedExpected, 'base64url')
    if (
      salt.byteLength !== PROFILE_SALT_BYTES ||
      derivedKey.byteLength !== PROFILE_DERIVED_KEY_BYTES
    ) {
      return null
    }
    return { salt, derivedKey }
  } catch {
    return null
  }
}

export function profileCredentialServerMaterialFromVerifier(verifier: string) {
  const parsed = parseProfileCredentialVerifier(verifier)
  if (!parsed) return null
  const challenge: ProfileCredentialServerChallenge = {
    kind: VERIFIER_PREFIX,
    salt: parsed.salt.toString('base64url'),
  }
  return { challenge, key: parsed.derivedKey }
}

export async function deriveProfileCredentialServerKey(
  credential: string,
  challenge: ProfileCredentialServerChallenge,
) {
  if (challenge.kind !== VERIFIER_PREFIX) {
    throw new Error('Unsupported profile credential derivation.')
  }
  const salt = Buffer.from(challenge.salt, 'base64url')
  if (salt.byteLength !== PROFILE_SALT_BYTES) {
    throw new Error('Invalid profile credential derivation salt.')
  }
  return deriveCredential(credential, salt)
}

export async function verifyProfileCredential(credential: string, verifier: string) {
  const parsed = parseProfileCredentialVerifier(verifier)
  if (!parsed) return false satisfies boolean
  try {
    const received = await deriveCredential(credential, parsed.salt)
    return constantTimeEqual(parsed.derivedKey, received)
  } catch {
    return false satisfies boolean
  }
}
