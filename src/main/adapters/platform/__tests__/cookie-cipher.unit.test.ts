import { createCipheriv } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { aes128CbcDecrypt, aes256GcmOpen } from '../cipher'
import { pbkdf2Sha1 } from '../key-derivation'

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const text = (value: string) => new TextEncoder().encode(value)

describe('platform adapter: cookie ciphers and PBKDF2', () => {
  // RFC 6070, PBKDF2-HMAC-SHA1 test vectors 1 and 2.
  it.each([
    [1, '0c60c80f961f0e71f3a9b524af6012062fe037a6'],
    [2, 'ea6c014dc72d6f8ccd1ed92ace1d41f0d8de8957'],
  ])('derives the RFC 6070 key at %i iterations', (iterations, expected) => {
    expect(hex(pbkdf2Sha1('password', 'salt', iterations, 20))).toBe(expected)
  })

  it('derives a key from an empty secret', () => {
    expect(pbkdf2Sha1('', text('saltysalt'), 1, 16)).toHaveLength(16)
  })

  it('decrypts AES-128-CBC that Node encrypted, and refuses another key', () => {
    const key = text('0123456789abcdef')
    const iv = new Uint8Array(16).fill(0x20)
    const cipher = createCipheriv('aes-128-cbc', key, iv)
    const ciphertext = Buffer.concat([cipher.update('cookie value'), cipher.final()])

    expect(new TextDecoder().decode(aes128CbcDecrypt(key, iv, ciphertext))).toBe('cookie value')
    expect(() => aes128CbcDecrypt(text('fedcba9876543210'), iv, ciphertext)).toThrow()
  })

  it('opens AES-256-GCM that Node encrypted with no additional data, and refuses a changed tag', () => {
    const key = text('0123456789abcdef0123456789abcdef')
    const nonce = new Uint8Array(12).fill(0x11)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    const ciphertext = Buffer.concat([cipher.update('cookie value'), cipher.final()])
    const tag = cipher.getAuthTag()

    expect(new TextDecoder().decode(aes256GcmOpen({ key, iv: nonce, ciphertext, tag }))).toBe(
      'cookie value',
    )
    const changed = Uint8Array.from(tag)
    changed[0] = (changed[0] ?? 0) ^ 1
    expect(() => aes256GcmOpen({ key, iv: nonce, ciphertext, tag: changed })).toThrow()
  })
})
