import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createEncryptedMcpSecretVault } from '../encrypted-mcp-secret-vault-service'
import { ProcessFileLockLostError } from '../process-file-lock'

const losses = vi.hoisted(() => ({ count: 0 }))
vi.mock('../process-file-lock', async (importOriginal) => {
  const { withLostProcessFileLocks } = await import('../../../test-support/lost-process-file-lock')
  return withLostProcessFileLocks(await importOriginal(), losses)
})

const encryption = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`encrypted:${value}`, 'utf8'),
  decryptStringAsync: async (value: Buffer) => ({
    result: value.toString('utf8').replace(/^encrypted:/, ''),
  }),
}

async function vault() {
  const root = await temporaryTestDirectory('openwaggle-mcp-vault-lost-')
  return createEncryptedMcpSecretVault(path.join(root, 'vault.json'), encryption)
}

describe('an MCP secret vault change whose file lock was lost', () => {
  it('is made again over the vault as the other process left it', async () => {
    const secrets = await vault()
    await secrets.set('kept-token', 'kept')
    losses.count = 1

    const saved = await secrets.set('docs-token', 'value')

    expect(saved.map((secret) => secret.name)).toEqual(['docs-token', 'kept-token'])
    expect(await secrets.resolve('docs-token')).toBe('value')
    expect(await secrets.resolve('kept-token')).toBe('kept')
  })

  it('fails when the lock is lost again', async () => {
    const secrets = await vault()
    losses.count = 2

    await expect(secrets.set('docs-token', 'value')).rejects.toBeInstanceOf(
      ProcessFileLockLostError,
    )
  })
})
