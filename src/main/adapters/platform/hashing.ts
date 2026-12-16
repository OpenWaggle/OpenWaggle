/**
 * Synchronous digests and comparisons (ADR 0083). Effect code uses `effect/crypto` (`Digest`,
 * `Mac`); this module is for synchronous code on hot paths, such as content hashes computed per
 * node or per file read, where an Effect per digest would only add cost.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

type DigestEncoding = 'hex' | 'base64' | 'base64url'

/** A SHA-256 digest fed in parts, for input that arrives in pieces. */
export interface Sha256Hasher {
  readonly update: (data: string | Uint8Array) => Sha256Hasher
  readonly digest: (encoding: DigestEncoding) => string
}

export function sha256Hasher() {
  const hash = createHash('sha256')
  const hasher: Sha256Hasher = {
    update: (data) => {
      hash.update(data)
      return hasher
    },
    digest: (encoding) => hash.digest(encoding),
  }
  return hasher
}

export function sha256(data: string | Uint8Array, encoding: DigestEncoding) {
  return createHash('sha256').update(data).digest(encoding)
}

export function hmacSha256(key: Uint8Array, data: string | Uint8Array, encoding: DigestEncoding) {
  return createHmac('sha256', key).update(data).digest(encoding)
}

function bytesOf(value: string | Uint8Array) {
  return typeof value === 'string' ? Buffer.from(value) : value
}

/** Whether `a` and `b` are equal, in time that depends only on their length. */
export function constantTimeEqual(a: string | Uint8Array, b: string | Uint8Array) {
  const left = bytesOf(a)
  const right = bytesOf(b)
  return left.byteLength === right.byteLength && timingSafeEqual(left, right)
}
