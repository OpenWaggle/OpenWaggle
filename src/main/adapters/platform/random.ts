/**
 * Random bytes and tokens for synchronous code (ADR 0089): a secret made at module load, a nonce
 * a caller needs before it can return. Effect code uses `SecureRandom` from `effect/crypto`, and a
 * random id needs no module at all: `globalThis.crypto.randomUUID()`.
 */
import { randomBytes as nodeRandomBytes } from 'node:crypto'

export function randomBytes(byteCount: number) {
  const bytes: Uint8Array = nodeRandomBytes(byteCount)
  return bytes
}

/** `byteCount` random bytes as base64url text, for nonces and capabilities. */
export function randomToken(byteCount: number) {
  return nodeRandomBytes(byteCount).toString('base64url')
}
