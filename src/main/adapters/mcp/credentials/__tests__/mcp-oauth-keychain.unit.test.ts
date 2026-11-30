import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  KeychainTimeoutError,
  keychainAnswer,
  MCP_OAUTH_KEYCHAIN_TIMEOUT_MS,
} from '../mcp-oauth-keychain'
import type { McpOAuthEncryption } from '../mcp-oauth-state-backend'

/** A keychain whose availability check waits until the test answers it. */
function promptingKeychain() {
  let answer: (available: boolean) => void = () => {}
  const isAsyncEncryptionAvailable = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve
      }),
  )
  const encryption: McpOAuthEncryption = {
    isAsyncEncryptionAvailable,
    encryptStringAsync: async (value) => Buffer.from(value),
    decryptStringAsync: async (value) => ({ result: value.toString() }),
  }
  return { encryption, isAsyncEncryptionAvailable, answer: (value: boolean) => answer(value) }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MCP sign-in keychain calls', () => {
  it('gives up on a keychain call that does not answer in time', async () => {
    const { encryption } = promptingKeychain()
    const answer = keychainAnswer(encryption, (keychain) => keychain.isAsyncEncryptionAvailable())
    const failure = expect(answer).rejects.toBeInstanceOf(KeychainTimeoutError)
    await vi.advanceTimersByTimeAsync(MCP_OAUTH_KEYCHAIN_TIMEOUT_MS)
    await failure
  })

  it('fails later calls at once while an earlier one has not answered, then asks again', async () => {
    const keychain = promptingKeychain()
    const first = keychainAnswer(keychain.encryption, (encryption) =>
      encryption.isAsyncEncryptionAvailable(),
    )
    const firstFailure = expect(first).rejects.toBeInstanceOf(KeychainTimeoutError)
    await vi.advanceTimersByTimeAsync(MCP_OAUTH_KEYCHAIN_TIMEOUT_MS)
    await firstFailure

    // Pi reads the sign-in on every request: none of them waits the full time again.
    const decrypt = vi.fn(keychain.encryption.decryptStringAsync)
    await expect(
      keychainAnswer(keychain.encryption, () => decrypt(Buffer.from('sealed'))),
    ).rejects.toBeInstanceOf(KeychainTimeoutError)
    expect(decrypt).not.toHaveBeenCalled()

    // The user answers the prompt: the next call reaches the keychain again.
    keychain.answer(true)
    await vi.advanceTimersByTimeAsync(0)
    await expect(
      keychainAnswer(keychain.encryption, () => decrypt(Buffer.from('sealed'))),
    ).resolves.toEqual({ result: 'sealed' })
    expect(decrypt).toHaveBeenCalledTimes(1)
    expect(keychain.isAsyncEncryptionAvailable).toHaveBeenCalledTimes(1)
  })

  it('keeps each keychain to its own calls', async () => {
    const stuck = promptingKeychain()
    const other = promptingKeychain()
    const failure = expect(
      keychainAnswer(stuck.encryption, (encryption) => encryption.isAsyncEncryptionAvailable()),
    ).rejects.toBeInstanceOf(KeychainTimeoutError)
    await vi.advanceTimersByTimeAsync(MCP_OAUTH_KEYCHAIN_TIMEOUT_MS)
    await failure

    await expect(
      keychainAnswer(other.encryption, (encryption) => encryption.encryptStringAsync('value')),
    ).resolves.toEqual(Buffer.from('value'))
  })
})
