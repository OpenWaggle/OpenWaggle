/**
 * Calls to the system keychain for MCP sign-ins, each bounded in time.
 *
 * Without a login keychain, or with a prompt nobody answers, macOS never returns from a keychain
 * call. Each call fails after `MCP_OAUTH_KEYCHAIN_TIMEOUT_MS` instead of holding the store's queue.
 * Once one has failed that way, later calls fail at once until it answers: Pi reads a sign-in on
 * every MCP request, and each would otherwise wait the full time again in the queue.
 */
import type { McpOAuthEncryption } from './mcp-oauth-state-backend'

/** How long a keychain call may take before it fails. */
export const MCP_OAUTH_KEYCHAIN_TIMEOUT_MS = 20_000

/** The keychain did not answer: nothing is known about the data, so a read is tried again. */
export class KeychainTimeoutError extends Error {}

export function isKeychainTimeout(error: unknown): error is Error {
  return (
    error instanceof KeychainTimeoutError ||
    (error instanceof Error && error.cause instanceof KeychainTimeoutError)
  )
}

/** Per keychain, the call that did not answer in time and has not answered since. */
const unanswered = new WeakMap<McpOAuthEncryption, Promise<unknown>>()

/**
 * The keychain's answer to `call`, or a `KeychainTimeoutError` once `MCP_OAUTH_KEYCHAIN_TIMEOUT_MS`
 * has passed. While an earlier call to the same keychain has not answered, `call` is not made and
 * this fails at once; the first call made after that one answers reaches the keychain again.
 */
export async function keychainAnswer<T>(
  encryption: McpOAuthEncryption,
  call: (encryption: McpOAuthEncryption) => Promise<T>,
) {
  if (unanswered.has(encryption)) {
    throw new KeychainTimeoutError('The system keychain has not answered an earlier request yet.')
  }
  const operation = call(encryption)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      unanswered.set(encryption, operation)
      const answered = () => {
        if (unanswered.get(encryption) === operation) unanswered.delete(encryption)
      }
      operation.then(answered, answered)
      reject(new KeychainTimeoutError('The system keychain did not answer in time.'))
    }, MCP_OAUTH_KEYCHAIN_TIMEOUT_MS)
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}
