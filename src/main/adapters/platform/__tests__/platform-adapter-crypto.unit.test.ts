import { describe, expect, it } from 'vitest'
import { aes256GcmOpen, aes256GcmSeal } from '../cipher'
import { scryptKey } from '../key-derivation'

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

describe('platform adapter: key derivation', () => {
  // RFC 7914, section 12, third vector.
  it('derives the RFC 7914 scrypt vector', async () => {
    const key = await scryptKey('password', new TextEncoder().encode('NaCl'), 64, {
      cost: 1024,
      blockSize: 8,
      parallelization: 16,
      maxMemoryBytes: 32 * 1024 * 1024,
    })
    expect(hex(key)).toBe(
      'fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640',
    )
  })

  // Recorded with node:crypto scrypt and the profile credential's parameters, so stored
  // verifiers keep verifying.
  it('derives the profile credential parameters as before', async () => {
    const key = await scryptKey('a'.repeat(43), new Uint8Array(16).fill(3), 32, {
      cost: 32_768,
      blockSize: 8,
      parallelization: 1,
      maxMemoryBytes: 64 * 1024 * 1024,
    })
    expect(Buffer.from(key).toString('base64url')).toBe(
      '8NP_SpyDyEIHjY92i7Uf_4bVis6LlU8NMamKFbgnSFQ',
    )
  })

  it('fails past its memory bound', async () => {
    await expect(
      scryptKey('secret', new Uint8Array(16), 32, {
        cost: 32_768,
        blockSize: 8,
        parallelization: 1,
        maxMemoryBytes: 1024 * 1024,
      }),
    ).rejects.toThrow()
  })
})

describe('platform adapter: AES-256-GCM', () => {
  const key = new Uint8Array(32).fill(1)
  const iv = new Uint8Array(12).fill(2)
  const additionalData = new TextEncoder().encode('caller\0profile')
  const plaintext = new TextEncoder().encode('cursor plaintext')

  // Recorded with node:crypto createCipheriv, so cursors sealed before still open.
  it('seals to the recorded ciphertext and tag', () => {
    const sealed = aes256GcmSeal({ key, iv, plaintext, additionalData })
    expect(hex(sealed.ciphertext)).toBe('64a3bb3a2525e18dbfadd5a628c2bac6')
    expect(hex(sealed.tag)).toBe('709b080d2c08d990ade2cf8b5bfcdf9a')
    expect(hex(aes256GcmOpen({ key, iv, ...sealed, additionalData }))).toBe(hex(plaintext))
  })

  it('refuses a changed tag, ciphertext or additional data', () => {
    const sealed = aes256GcmSeal({ key, iv, plaintext, additionalData })
    const flipped = (bytes: Uint8Array) =>
      bytes.map((byte, index) => (index === 0 ? byte ^ 1 : byte))
    expect(() =>
      aes256GcmOpen({
        key,
        iv,
        ciphertext: sealed.ciphertext,
        tag: flipped(sealed.tag),
        additionalData,
      }),
    ).toThrow()
    expect(() =>
      aes256GcmOpen({
        key,
        iv,
        ciphertext: flipped(sealed.ciphertext),
        tag: sealed.tag,
        additionalData,
      }),
    ).toThrow()
    expect(() =>
      aes256GcmOpen({ key, iv, ...sealed, additionalData: new TextEncoder().encode('other') }),
    ).toThrow()
  })

  it('refuses a tag cut short, which GCM would otherwise verify', () => {
    const sealed = aes256GcmSeal({ key, iv, plaintext, additionalData })
    for (const length of [4, 8, 12, 14]) {
      expect(() =>
        aes256GcmOpen({ key, iv, ...sealed, tag: sealed.tag.subarray(0, length), additionalData }),
      ).toThrow()
    }
  })
})
