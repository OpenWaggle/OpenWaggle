import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeHostSecretSealing, storeSealing } from '../../secrets/host-secret-sealing'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createProviderTokenStore } from '../provider-token-store'

async function tokenStore() {
  const root = await temporaryTestDirectory('ow-provider-tokens-')
  const file = path.join(root, 'source-control-tokens.host.json')
  const sealing = storeSealing(makeHostSecretSealing(root), 'source-control-tokens')
  return { store: createProviderTokenStore(file, sealing), file }
}

describe('the saved source-control token store', () => {
  it('seals each token per host, lists hosts without opening them, and replaces and removes one', async () => {
    const { store, file } = await tokenStore()

    await store.save('github', 'GitHub.com', '  ghp_first  ')
    await store.save('github', 'ghe.acme.io:8443', 'ghp_enterprise')
    await store.save('github', 'github.com', 'ghp_second')

    expect(await store.list()).toEqual([
      { provider: 'github', host: 'ghe.acme.io:8443', savedAt: expect.any(Number) },
      { provider: 'github', host: 'github.com', savedAt: expect.any(Number) },
    ])
    expect(await store.read('github', 'github.com')).toBe('ghp_second')
    expect(await store.read('github', 'ghe.acme.io:8443')).toBe('ghp_enterprise')
    expect(await store.read('gitlab', 'github.com')).toBeNull()
    const written = await readFile(file, 'utf8')
    expect(written).not.toContain('ghp_')

    await store.remove('github', 'github.com')
    expect(await store.read('github', 'github.com')).toBeNull()
    expect((await store.list()).map((token) => token.host)).toEqual(['ghe.acme.io:8443'])
  })

  // A crafted remote host must never become a vault entry name.
  it('refuses a host that is not a host name, and an empty token', async () => {
    const { store } = await tokenStore()

    await expect(store.save('github', 'github.com/../x', 'ghp_x')).rejects.toThrow(
      'A token can only be saved for a host name.',
    )
    await expect(store.save('github', 'github.com', '   ')).rejects.toThrow(
      'A token cannot be empty.',
    )
    expect(await store.list()).toEqual([])
  })

  it('says a host name is too long for a saved token, rather than failing', async () => {
    const { store } = await tokenStore()
    const host = `${'a'.repeat(60)}.${'b'.repeat(60)}.example.com`

    await expect(store.save('github', host, 'ghp_x')).rejects.toThrow(
      'A token cannot be saved for this host: OpenWaggle saves tokens only for host names of up to 121 characters.',
    )
    expect(await store.read('github', host)).toBeNull()
  })
})
