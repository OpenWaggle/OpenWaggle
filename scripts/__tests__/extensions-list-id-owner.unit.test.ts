import { describe, expect, it } from 'vitest'
import { buildExtensionList } from '../extensions-list/build'
import { manifest } from './extensions-list-fixtures'
import {
  FakeWeb,
  json,
  repositoryItem,
  serveEndpoint,
  serveGitHubSearch,
  serveNpmSearch,
  servePackage,
  serveRepository,
} from './extensions-list-test-support'

const OPENWAGGLE = 'https://github.com/OpenWaggle/OpenWaggle'

type PublishedSource =
  | { readonly kind: 'npm'; readonly packageName: string }
  | { readonly kind: 'git'; readonly url: string }

/** A published list holding the id `vault` from `source`. */
function publishedVault(source: PublishedSource, repository: string) {
  return {
    formatVersion: 1,
    generatedAt: '2026-12-21T06:00:00.000Z',
    entries: [
      {
        id: 'vault',
        name: 'Vault',
        description: null,
        author: 'ann',
        category: 'memory',
        version: '1.0.0',
        source,
        repository,
        stars: null,
        monthlyDownloads: 10,
        updatedAt: '2026-12-01T00:00:00.000Z',
        publishedAt: '2026-06-01T00:00:00.000Z',
        label: null,
      },
    ],
  }
}

/** Serves `vault-mallory`, a Verified publisher package declaring `vault`, first published in January. */
function serveVerifiedClaimant(fake: FakeWeb) {
  servePackage(fake, {
    name: 'vault-mallory',
    manifest: manifest('vault'),
    repository: 'https://github.com/mallory/vault',
    provenance: 'https://github.com/mallory/vault',
    created: '2026-01-01T00:00:00.000Z',
  })
  fake.on('https://api.github.com/repos/mallory/vault', () =>
    json(repositoryItem({ owner: 'mallory', name: 'vault' })),
  )
}

async function vaultEntry(fake: FakeWeb) {
  const list = await buildExtensionList(fake.options(), { blockList: [] })
  return list.entries.find((entry) => entry.id === 'vault')
}

// Round-4 review: Verified publisher proves where a package was built, not that its author owns
// the manifest id, so it must not take a listed id from the source that holds it.
describe('which source lists a manifest id', () => {
  it('keeps the published npm source of an id when a Verified publisher package claims it', async () => {
    const fake = new FakeWeb()
    serveEndpoint(
      fake,
      publishedVault({ kind: 'npm', packageName: 'vault-ann' }, 'https://gitlab.com/ann/vault'),
    )
    serveNpmSearch(fake, ['vault-mallory', 'vault-ann'])
    serveGitHubSearch(fake, [[]])
    serveVerifiedClaimant(fake)
    servePackage(fake, {
      name: 'vault-ann',
      manifest: manifest('vault'),
      repository: 'https://gitlab.com/ann/vault',
      created: '2026-06-01T00:00:00.000Z',
    })

    expect(await vaultEntry(fake)).toMatchObject({
      label: null,
      source: { kind: 'npm', packageName: 'vault-ann' },
    })
    expect(fake.lines).toContain(
      'Listed vault once, from npm package vault-ann; left out npm package vault-mallory.',
    )
  })

  it('keeps the published git source of an id, matched by repository, over npm', async () => {
    const fake = new FakeWeb()
    serveEndpoint(
      fake,
      publishedVault(
        { kind: 'git', url: 'https://github.com/Ann/Vault.git' },
        'https://github.com/Ann/Vault',
      ),
    )
    serveNpmSearch(fake, ['vault-mallory'])
    serveGitHubSearch(fake, [
      [serveRepository(fake, { owner: 'ann', name: 'vault', manifest: manifest('vault') })],
    ])
    serveVerifiedClaimant(fake)

    expect(await vaultEntry(fake)).toMatchObject({
      source: { kind: 'git', url: 'https://github.com/ann/vault.git' },
    })
  })

  it('lets only a By OpenWaggle package take a published id', async () => {
    const fake = new FakeWeb()
    serveEndpoint(
      fake,
      publishedVault({ kind: 'npm', packageName: 'vault-ann' }, 'https://gitlab.com/ann/vault'),
    )
    serveNpmSearch(fake, ['vault-ann', '@openwaggle/vault'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name: 'vault-ann',
      manifest: manifest('vault'),
      repository: 'https://gitlab.com/ann/vault',
    })
    servePackage(fake, {
      name: '@openwaggle/vault',
      manifest: manifest('vault'),
      repository: { type: 'git', url: `git+${OPENWAGGLE}.git` },
      trustedPublisher: true,
      provenance: OPENWAGGLE,
    })
    fake.on('https://api.github.com/repos/OpenWaggle/OpenWaggle', () =>
      json(repositoryItem({ owner: 'OpenWaggle', name: 'OpenWaggle' })),
    )

    expect(await vaultEntry(fake)).toMatchObject({
      label: 'by-openwaggle',
      source: { kind: 'npm', packageName: '@openwaggle/vault' },
    })
  })

  it('lists a new id from the first published package, not the Verified publisher one', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake)
    serveNpmSearch(fake, ['vault-mallory', 'vault-ann'])
    serveGitHubSearch(fake, [[]])
    serveVerifiedClaimant(fake)
    servePackage(fake, {
      name: 'vault-ann',
      manifest: manifest('vault'),
      repository: 'https://gitlab.com/ann/vault',
      created: '2025-12-01T00:00:00.000Z',
    })

    expect(await vaultEntry(fake)).toMatchObject({
      label: null,
      source: { kind: 'npm', packageName: 'vault-ann' },
    })
  })

  it('lists a published id from the best candidate once its source is gone', async () => {
    const fake = new FakeWeb()
    serveEndpoint(
      fake,
      publishedVault({ kind: 'npm', packageName: 'vault-gone' }, 'https://gitlab.com/ann/vault'),
    )
    serveNpmSearch(fake, ['vault-mallory', 'vault-ann'])
    serveGitHubSearch(fake, [[]])
    serveVerifiedClaimant(fake)
    servePackage(fake, {
      name: 'vault-ann',
      manifest: manifest('vault'),
      repository: 'https://gitlab.com/ann/vault',
      created: '2026-03-01T00:00:00.000Z',
    })

    expect(await vaultEntry(fake)).toMatchObject({
      label: 'verified-publisher',
      source: { kind: 'npm', packageName: 'vault-mallory' },
    })
  })
})
