/**
 * Password-style key derivation (ADR 0089). Effect's `effect/crypto` has no scrypt, and its PBKDF2
 * runs on `crypto.subtle`, one thread-pool job per key, where another browser's cookie key is
 * derived while its cookies are read, so this module is the one place main code derives a key
 * from a secret.
 */
import { pbkdf2Sync, scrypt } from 'node:crypto'

export interface ScryptParameters {
  /** CPU and memory cost (N), a power of two. */
  readonly cost: number
  /** Block size (r). */
  readonly blockSize: number
  /** Parallelization (p). */
  readonly parallelization: number
  /** The most memory the derivation may use; scrypt fails past it. */
  readonly maxMemoryBytes: number
}

/** scrypt over `secret` (as UTF-8) and `salt`, `keyBytes` long. Runs on libuv's thread pool. */
export function scryptKey(
  secret: string,
  salt: Uint8Array,
  keyBytes: number,
  parameters: ScryptParameters,
) {
  return new Promise<Uint8Array>((resolve, reject) => {
    scrypt(
      secret,
      salt,
      keyBytes,
      {
        N: parameters.cost,
        r: parameters.blockSize,
        p: parameters.parallelization,
        maxmem: parameters.maxMemoryBytes,
      },
      (error, derivedKey) => {
        if (error) reject(error)
        else resolve(derivedKey)
      },
    )
  })
}

/** PBKDF2 with HMAC-SHA-1 over `secret` (as UTF-8), `keyBytes` long. */
export function pbkdf2Sha1(
  secret: string,
  salt: string | Uint8Array,
  iterations: number,
  keyBytes: number,
) {
  const key: Uint8Array = pbkdf2Sync(secret, salt, iterations, keyBytes, 'sha1')
  return key
}
