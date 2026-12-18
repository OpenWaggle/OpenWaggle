import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type PlatformServices, PlatformServicesLive } from '../../../platform/platform-services'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { recordKeychainSecretMoved } from '../keychain-secret-sources'
import { unopenedKeychainSecrets } from '../keychain-secrets-unopened'

async function profile() {
  const root = await temporaryTestDirectory('keychain-unopened-')
  const userData = path.join(root, 'user-data')
  await mkdir(path.join(userData, 'mcp'), { recursive: true })
  return { userData, sharedMcpDirectory: path.join(root, 'shared-mcp') }
}

const run = <A, E>(effect: Effect.Effect<A, E, PlatformServices>) =>
  Effect.runPromise(effect.pipe(Effect.provide(PlatformServicesLive)))

describe('the keychain-sealed secrets Settings asks for again (ADR 0090)', () => {
  it('names nothing before the desktop app has moved anything', async () => {
    const locations = await profile()

    await expect(run(unopenedKeychainSecrets(locations))).resolves.toEqual({
      webSearchKeys: [],
      mcpSecrets: [],
    })
  })

  it('names the web search keys and MCP secrets the move could not open in this build’s stores', async () => {
    const locations = await profile()
    const record = (kind: 'web-search-keys' | 'mcp-vault', file: string, unopened: string[]) =>
      run(
        recordKeychainSecretMoved(
          locations,
          { kind, path: file, shared: false },
          { fileVersion: '1:1:1', unopened },
        ),
      )
    await record('web-search-keys', path.join(locations.userData, 'web-search-keys.json'), ['exa'])
    await record('mcp-vault', path.join(locations.userData, 'mcp', 'vault.json'), ['TOKEN'])
    // Another build's store records nothing to enter again, and is not this build's to name.
    await record('mcp-vault', path.join(locations.sharedMcpDirectory, 'vault.json'), ['OTHER'])

    await expect(run(unopenedKeychainSecrets(locations))).resolves.toEqual({
      webSearchKeys: ['exa'],
      mcpSecrets: ['TOKEN'],
    })
  })

  it('names nothing when the record cannot be read', async () => {
    const locations = await profile()
    await writeFile(path.join(locations.userData, 'keychain-secret-move.json'), 'not json')

    await expect(run(unopenedKeychainSecrets(locations))).resolves.toEqual({
      webSearchKeys: [],
      mcpSecrets: [],
    })
  })
})
