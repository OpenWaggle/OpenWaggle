import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'

const profile = vi.hoisted(() => ({ userData: '' }))
vi.mock('../../../host-shell/app-paths', () => ({
  appPaths: { userData: () => profile.userData },
}))

const { resolveLocalSessionHostPaths } = await import('../../../session-host/local-session-paths')
const { hostSecretSealing, liveHostSecretSealing } = await import('../host-secret-sealing')

/** Every Host key file below `root`, relative to it. */
async function keyFiles(root: string) {
  const entries = await readdir(root, { recursive: true })
  return entries.filter((entry) => path.basename(entry) === 'host-secret-key.bin')
}

// PR #640 QA: web search keys and MCP secrets sealed with a key in <userData>/secrets, profile
// credentials with another in <userData>/session-host/secrets.
describe('one Host key per profile (ADR 0090)', () => {
  it('seals web search keys, MCP secrets and sign-ins, and profile credentials with one key', async () => {
    profile.userData = await temporaryTestDirectory('host-key-location-')
    // Where the profile credential commands of the CLI, the window and the Host find their store.
    const { stateRoot } = resolveLocalSessionHostPaths({ userDataRoot: profile.userData })
    const credentials = hostSecretSealing(stateRoot)

    const webSearch = await liveHostSecretSealing.webSearchKeys.encryptStringAsync('key', 'brave')
    await liveHostSecretSealing.mcpVault.encryptStringAsync('secret', 'GITHUB_TOKEN')
    await liveHostSecretSealing.mcpOAuth.encryptStringAsync('{}')
    await credentials.seal({ store: 'profile-credential', name: 'ci' }, 'credential')

    expect(await keyFiles(profile.userData)).toEqual([
      path.join('session-host', 'secrets', 'host-secret-key.bin'),
    ])
    // The same key opens each store's values.
    await expect(
      credentials.open({ store: 'web-search-keys', name: 'brave' }, webSearch),
    ).resolves.toBe('key')
  })
})
