import { describe, expect, it } from 'vitest'
import { buildExtensionList } from '../extensions-list/build'
import { attestations, manifest } from './extensions-list-fixtures'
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

function web() {
  const fake = new FakeWeb()
  serveEndpoint(fake)
  return fake
}

/** Serves `GET /repos/<owner>/<name>` for a public repository. */
function publicRepository(fake: FakeWeb, owner: string, name: string) {
  fake.on(`https://api.github.com/repos/${owner}/${name}`, () =>
    json(repositoryItem({ owner, name })),
  )
}

async function labelOf(fake: FakeWeb, id: string) {
  const list = await buildExtensionList(fake.options(), { blockList: [] })
  return list.entries.find((entry) => entry.id === id)
}

describe('extension list labels', () => {
  it('marks an @openwaggle/ package built in the OpenWaggle repository By OpenWaggle', async () => {
    const fake = web()
    serveNpmSearch(fake, ['@openwaggle/obsidian-vault'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name: '@openwaggle/obsidian-vault',
      manifest: manifest('obsidian-vault', { category: 'memory' }),
      repository: {
        type: 'git',
        url: `git+${OPENWAGGLE}.git`,
        directory: 'extensions/obsidian-vault',
      },
      trustedPublisher: true,
      provenance: OPENWAGGLE,
    })
    publicRepository(fake, 'OpenWaggle', 'OpenWaggle')

    const entry = await labelOf(fake, 'obsidian-vault')

    expect(entry).toMatchObject({
      label: 'by-openwaggle',
      // A trusted publisher is a CI workflow, so the author is the repository owner.
      author: 'OpenWaggle',
      category: 'memory',
      repository: `${OPENWAGGLE}/tree/HEAD/extensions/obsidian-vault`,
    })
  })

  // Decision Q43: only OpenWaggle can publish to the scope, so the scope alone is the fact.
  it.each([
    ['without provenance', undefined],
    ['built elsewhere', 'https://github.com/someone/fork'],
  ])('marks an @openwaggle/ package %s By OpenWaggle', async (_case, provenance) => {
    const fake = web()
    serveNpmSearch(fake, ['@openwaggle/plain'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name: '@openwaggle/plain',
      manifest: manifest('ext'),
      repository: `git+${OPENWAGGLE}.git`,
      ...(provenance === undefined ? {} : { provenance }),
    })
    publicRepository(fake, 'OpenWaggle', 'OpenWaggle')

    expect((await labelOf(fake, 'ext'))?.label).toBe('by-openwaggle')
  })

  it.each([
    ['an unscoped package naming the OpenWaggle repository', 'openwaggle-thing', undefined, null],
    ['another scope naming the OpenWaggle repository', '@other/thing', undefined, null],
    // Built in the repository it lists, which is what Verified publisher states.
    [
      'another scope built in the OpenWaggle repository',
      '@other/thing',
      OPENWAGGLE,
      'verified-publisher',
    ],
  ])('does not mark %s By OpenWaggle', async (_case, name, provenance, label) => {
    const fake = web()
    serveNpmSearch(fake, [name])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name,
      manifest: manifest('ext'),
      repository: `git+${OPENWAGGLE}.git`,
      ...(provenance === undefined ? {} : { provenance }),
    })
    publicRepository(fake, 'OpenWaggle', 'OpenWaggle')

    expect((await labelOf(fake, 'ext'))?.label).toBe(label)
  })

  it('marks a package Verified publisher when its provenance names the public repository it lists', async () => {
    const fake = web()
    serveNpmSearch(fake, ['good-ext'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name: 'good-ext',
      repository: 'https://github.com/Ann/Good-Ext',
      provenance: 'https://github.com/ann/good-ext',
      publisher: 'ann',
    })
    publicRepository(fake, 'Ann', 'Good-Ext')

    expect(await labelOf(fake, 'good-ext')).toMatchObject({
      label: 'verified-publisher',
      author: 'ann',
    })
  })

  it.each([
    ['names another repository', 'https://github.com/mallory/other', true],
    ['names a repository GitHub does not serve publicly', 'https://github.com/ann/good-ext', false],
  ])('gives no label when the provenance %s', async (_case, provenance, repositoryIsPublic) => {
    const fake = web()
    serveNpmSearch(fake, ['good-ext'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name: 'good-ext',
      repository: 'https://github.com/ann/good-ext',
      provenance,
    })
    fake.on('https://api.github.com/repos/ann/good-ext', () =>
      repositoryIsPublic
        ? json(repositoryItem({ owner: 'ann', name: 'good-ext' }))
        : json({ message: 'Not Found' }, { status: 404 }),
    )

    expect((await labelOf(fake, 'good-ext'))?.label).toBeNull()
  })

  it('ignores provenance about another tarball', async () => {
    const fake = web()
    serveNpmSearch(fake, ['good-ext'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name: 'good-ext',
      repository: 'https://github.com/ann/good-ext',
      provenance: 'https://github.com/ann/good-ext',
    })
    publicRepository(fake, 'ann', 'good-ext')
    fake.on('https://registry.npmjs.org/-/npm/v1/attestations/good-ext@1.2.0', () =>
      json(
        attestations(
          'good-ext',
          '1.2.0',
          Buffer.from('another tarball'),
          'https://github.com/ann/good-ext',
        ),
      ),
    )

    expect((await labelOf(fake, 'good-ext'))?.label).toBeNull()
  })

  it('marks a repository of the OpenWaggle organisation By OpenWaggle, and no other', async () => {
    const fake = web()
    serveNpmSearch(fake, [])
    serveGitHubSearch(fake, [
      [
        serveRepository(fake, { owner: 'OpenWaggle', name: 'kanban' }),
        serveRepository(fake, { owner: 'openwaggle-fan', name: 'board' }),
      ],
    ])

    const list = await buildExtensionList(fake.options(), { blockList: [] })

    expect(list.entries.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: 'board', label: null },
      { id: 'kanban', label: 'by-openwaggle' },
    ])
  })

  // Round-3 review: the oldest package won an id, so anyone could publish a listed id first and
  // keep the labelled extension out.
  it('lists an id from the labelled package, even when an unlabelled one is older', async () => {
    const fake = web()
    serveNpmSearch(fake, ['obsidian-vault-squat', '@openwaggle/obsidian-vault'])
    serveGitHubSearch(fake, [[serveRepository(fake, { owner: 'squat', name: 'obsidian-vault' })]])
    servePackage(fake, {
      name: 'obsidian-vault-squat',
      manifest: manifest('obsidian-vault'),
      created: '2026-01-01T00:00:00.000Z',
    })
    servePackage(fake, {
      name: '@openwaggle/obsidian-vault',
      manifest: manifest('obsidian-vault'),
      repository: { type: 'git', url: `git+${OPENWAGGLE}.git` },
      created: '2026-12-01T00:00:00.000Z',
      trustedPublisher: true,
      provenance: OPENWAGGLE,
    })
    publicRepository(fake, 'OpenWaggle', 'OpenWaggle')

    const entry = await labelOf(fake, 'obsidian-vault')

    expect(entry).toMatchObject({
      label: 'by-openwaggle',
      source: { kind: 'npm', packageName: '@openwaggle/obsidian-vault' },
    })
  })
})
