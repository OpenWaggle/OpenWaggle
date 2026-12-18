import { TIME_UNIT } from '@shared/constants/time'
import { McpVaultError } from '../../ports/mcp-errors'

/**
 * How long an asynchronous keychain call may take. Without a login keychain, or with a prompt
 * nobody answers, macOS never returns from it; the operation fails instead of hanging a Run or a
 * save.
 */
export const MCP_KEYCHAIN_TIMEOUT_MS = 20_000

/** The keychain's answer, or a clear failure once `MCP_KEYCHAIN_TIMEOUT_MS` has passed. */
async function answered<T>(operation: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new McpVaultError({
            reason: 'encryption-unavailable',
            message: `The system keychain did not answer within ${String(MCP_KEYCHAIN_TIMEOUT_MS / TIME_UNIT.MILLISECONDS_PER_SECOND)} s, so the MCP secret could not be read or saved. Unlock the keychain, or answer its prompt, and try again.`,
          }),
        ),
      MCP_KEYCHAIN_TIMEOUT_MS,
    )
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Electron's asynchronous `safeStorage` calls (the `SecureStorage` port, ADR 0064), or the Session
 * Host's sealing (ADR 0090), which binds each value to `name`, the entry it is saved under; the
 * keychain ignores the name.
 */
export interface McpVaultEncryption {
  readonly isAsyncEncryptionAvailable: () => Promise<boolean>
  readonly encryptStringAsync: (value: string, name: string) => Promise<Buffer>
  readonly decryptStringAsync: (value: Buffer, name: string) => Promise<{ readonly result: string }>
}

export async function encryptionAvailable(encryption: McpVaultEncryption) {
  return answered(encryption.isAsyncEncryptionAvailable())
}

/** Seals `value`, the entry `name`'s. */
export async function encrypt(encryption: McpVaultEncryption, value: string, name: string) {
  return answered(encryption.encryptStringAsync(value, name))
}

/** Opens `value`, the entry `name`'s. */
export async function decrypt(encryption: McpVaultEncryption, value: Buffer, name: string) {
  return (await answered(encryption.decryptStringAsync(value, name))).result
}
