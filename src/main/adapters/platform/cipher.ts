/**
 * Synchronous ciphers (ADR 0089), for values a caller seals and opens while answering, such as the
 * Host's opaque event cursors, and for values decrypted one after another in a loop, such as
 * another browser's cookies during an import. Effect's `effect/crypto` has no synchronous cipher:
 * it runs on `crypto.subtle`, one thread-pool job per value, which on 5,000 cookies measured 4 to
 * 30 times slower than Node's. So this module is the one place main code reads Node's ciphers.
 */
import { createCipheriv, createDecipheriv } from 'node:crypto'

const AES_256_GCM = 'aes-256-gcm'
const AES_128_CBC = 'aes-128-cbc'
/** GCM's whole tag: a shorter one, which GCM would otherwise verify, is refused. */
const GCM_TAG_BYTES = 16

/** Encrypts `plaintext` under a 32-byte `key` and a 12-byte `iv`, binding `additionalData`. */
export function aes256GcmSeal(input: {
  readonly key: Uint8Array
  readonly iv: Uint8Array
  readonly plaintext: Uint8Array
  readonly additionalData: Uint8Array
}) {
  const cipher = createCipheriv(AES_256_GCM, input.key, input.iv, {
    authTagLength: GCM_TAG_BYTES,
  })
  cipher.setAAD(input.additionalData)
  const ciphertext: Uint8Array = Buffer.concat([cipher.update(input.plaintext), cipher.final()])
  const tag: Uint8Array = cipher.getAuthTag()
  return { ciphertext, tag }
}

/**
 * Decrypts AES-256-GCM with a 16-byte `tag`, binding `additionalData` when given (as
 * {@link aes256GcmSeal} sealed it); throws when the tag, key, iv or data differ, or the tag is
 * shorter than 16 bytes.
 */
export function aes256GcmOpen(input: {
  readonly key: Uint8Array
  readonly iv: Uint8Array
  readonly ciphertext: Uint8Array
  readonly tag: Uint8Array
  readonly additionalData?: Uint8Array
}) {
  const decipher = createDecipheriv(AES_256_GCM, input.key, input.iv, {
    authTagLength: GCM_TAG_BYTES,
  })
  if (input.additionalData) decipher.setAAD(input.additionalData)
  decipher.setAuthTag(input.tag)
  const plaintext: Uint8Array = Buffer.concat([decipher.update(input.ciphertext), decipher.final()])
  return plaintext
}

/** Decrypts AES-128-CBC with PKCS#7 padding; throws when the key, iv or padding is wrong. */
export function aes128CbcDecrypt(key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array) {
  const decipher = createDecipheriv(AES_128_CBC, key, iv)
  const plaintext: Uint8Array = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return plaintext
}
