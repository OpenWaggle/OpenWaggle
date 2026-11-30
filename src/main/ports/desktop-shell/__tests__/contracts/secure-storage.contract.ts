import { expect } from 'vitest'
import { definePortContract } from './port-contract'
import type { SecureStorageShape } from '../../secure-storage'

export interface SecureStorageContractHarness {
  readonly subject: SecureStorageShape
  /** A secret sealed as versions before Electron 45 sealed it, with the synchronous call. */
  readonly sealedByOlderVersion: (plainText: string) => Buffer
  /** Makes the operating system's key store unavailable, as on a Linux box without one. */
  readonly makeUnavailable: () => void
}

export const secureStorageContract = definePortContract<SecureStorageContractHarness>(
  'SecureStorage',
  {
    'round-trips a secret without storing it in the clear': async ({ subject }) => {
      await expect(subject.isAsyncEncryptionAvailable()).resolves.toBe(true)
      const secret = 'sk-contract-secret-ü'
      const encrypted = await subject.encryptStringAsync(secret)
      expect(encrypted.toString('utf8')).not.toContain(secret)
      await expect(subject.decryptStringAsync(encrypted)).resolves.toEqual(
        expect.objectContaining({ result: secret }),
      )
    },

    'opens what older versions sealed with the synchronous call': async ({
      subject,
      sealedByOlderVersion,
    }) => {
      const secret = 'sk-contract-older-ü'
      await expect(subject.decryptStringAsync(sealedByOlderVersion(secret))).resolves.toEqual(
        expect.objectContaining({ result: secret }),
      )
    },

    'refuses bytes it did not write': async ({ subject }) => {
      await expect(subject.decryptStringAsync(Buffer.from('not a stored secret'))).rejects.toThrow()
    },

    'refuses instead of storing in the clear when no key store is available': async ({
      subject,
      makeUnavailable,
    }) => {
      makeUnavailable()
      await expect(subject.isAsyncEncryptionAvailable()).resolves.toBe(false)
      await expect(subject.encryptStringAsync('secret')).rejects.toThrow()
    },
  },
)
