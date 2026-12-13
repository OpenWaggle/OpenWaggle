import { Context } from 'effect'

/**
 * Encrypts small secrets with a key the operating system keeps for this user (ADR 0064): the MCP
 * secret vault, MCP OAuth credentials and CLI profile credentials.
 *
 * Only the asynchronous calls are offered. They reach the key store off the calling thread; the
 * synchronous ones Electron 45 deprecates did it on the main thread, where a slow or prompting
 * keychain stalled the Host (`.agents/memory/mcp.md`). The format is the same, so
 * `decryptStringAsync` opens what the synchronous `encryptString` sealed in older versions.
 * `encryptStringAsync` rejects when `isAsyncEncryptionAvailable()` is false, and
 * `decryptStringAsync` rejects for bytes this storage did not write.
 */
export interface SecureStorageShape {
  readonly isAsyncEncryptionAvailable: () => Promise<boolean>
  readonly encryptStringAsync: (plainText: string) => Promise<Buffer>
  readonly decryptStringAsync: (encrypted: Buffer) => Promise<{ readonly result: string }>
}

export class SecureStorage extends Context.Service<SecureStorage, SecureStorageShape>()(
  '@openwaggle/SecureStorage',
) {}
