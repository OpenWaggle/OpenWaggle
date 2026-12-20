import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createEncryptedMcpSecretVault } from '../encrypted-mcp-secret-vault-service'
import { ProcessFileLockLostError } from '../process-file-lock'

const losses = vi.hoisted(() => ({ count: 0, changeLands: false }))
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
  beforeEach(() => {
    losses.count = 0
    losses.changeLands = false
  })

  it('is made again over the vault as the other process left it', async () => {
    const secrets = await vault()
    await secrets.set('kept-token', 'kept')
    losses.count = 1

    const saved = await secrets.set('docs-token', 'value')

    expect(saved.map((secret) => secret.name)).toEqual(['docs-token', 'kept-token'])
    expect(await secrets.resolve('docs-token')).toBe('value')
    expect(await secrets.resolve('kept-token')).toBe('kept')
  })

  it('imports a secret again, and says it imported it, when the first import was undone', async () => {
    const secrets = await vault()
    losses.count = 1

    expect(await secrets.importSecret('docs-token', 'value')).toBe(true)
    expect(await secrets.resolve('docs-token')).toBe('value')
  })

  it('says it imported a secret whose first import landed before the lock was found lost', async () => {
    const secrets = await vault()
    losses.count = 1
    losses.changeLands = true

    // The second run finds the secret saved and keeps it; the import still happened.
    expect(await secrets.importSecret('docs-token', 'value')).toBe(true)
    expect(await secrets.resolve('docs-token')).toBe('value')
  })

  it('removes a secret whose first removal landed before the lock was found lost', async () => {
    const secrets = await vault()
    await secrets.set('docs-token', 'value')
    await secrets.set('kept-token', 'kept')
    losses.count = 1
    losses.changeLands = true

    const left = await secrets.remove('docs-token')

    expect(left.map((secret) => secret.name)).toEqual(['kept-token'])
    expect(await secrets.has('docs-token')).toBe(false)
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
