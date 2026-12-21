import { describe, expect, it } from 'vitest'
import { buildExtensionList } from '../extensions-list/build'
import { manifest } from './extensions-list-fixtures'
import {
  FakeWeb,
  GITHUB_SEARCH,
  json,
  repositoryItem,
  serveEndpoint,
  serveGitHubSearch,
  serveNpmSearch,
  serveNpmSearchPage,
  servePackage,
  serveRepository,
} from './extensions-list-test-support'

function web() {
  const fake = new FakeWeb()
  serveEndpoint(fake)
  return fake
}

async function build(
  fake: FakeWeb,
  blockList: Parameters<typeof buildExtensionList>[1]['blockList'] = [],
) {
  return buildExtensionList(fake.options(), { blockList })
}

describe('buildExtensionList', () => {
  it('lists an npm package from its tarball manifest, with its facts', async () => {
    const fake = web()
    serveNpmSearch(fake, ['kanban-board'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, {
      name: 'kanban-board',
      manifest: manifest('kanban', {
        name: 'Kanban',
        category: 'Workflow',
        description: 'Boards.',
      }),
      repository: { type: 'git', url: 'git+ssh://git@github.com/ann/kanban.git' },
      publisher: 'ann',
      created: '2026-06-01T10:00:00.000Z',
      published: '2026-12-01T10:00:00.000Z',
      downloads: 1234,
    })
    fake.on('https://api.github.com/repos/ann/kanban', () =>
      json(repositoryItem({ owner: 'ann', name: 'kanban', stars: 31 })),
    )

    const list = await build(fake)

    expect(list).toEqual({
      formatVersion: 1,
      generatedAt: '2026-12-21T09:00:00.000Z',
      entries: [
        {
          id: 'kanban',
          name: 'Kanban',
          description: 'Boards.',
          author: 'ann',
          category: 'workflow',
          version: '1.2.0',
          source: { kind: 'npm', packageName: 'kanban-board' },
          repository: 'https://github.com/ann/kanban',
          stars: 31,
          monthlyDownloads: 1234,
          updatedAt: '2026-12-01T10:00:00.000Z',
          publishedAt: '2026-06-01T10:00:00.000Z',
          label: null,
        },
      ],
    })
    const github = fake.requests.find(({ url }) => url === GITHUB_SEARCH)
    expect(new Headers(github?.init.headers).get('Authorization')).toBe('Bearer workflow-token')
  })

  it('lists a GitHub repository from the manifest on its default branch', async () => {
    const fake = web()
    serveNpmSearch(fake, [])
    serveGitHubSearch(fake, [
      [
        serveRepository(fake, {
          owner: 'bo',
          name: 'notes',
          stars: 3,
          description: 'From GitHub.',
        }),
      ],
    ])

    const [entry] = (await build(fake)).entries

    expect(entry).toEqual({
      id: 'notes',
      name: 'Extension notes',
      description: 'From GitHub.',
      author: 'bo',
      category: 'other',
      version: '1.0.0',
      source: { kind: 'git', url: 'https://github.com/bo/notes.git' },
      repository: 'https://github.com/bo/notes',
      stars: 3,
      monthlyDownloads: null,
      updatedAt: '2026-12-19T08:00:00.000Z',
      publishedAt: '2026-03-02T12:00:00.000Z',
      label: null,
    })
  })

  it('reads every page of npm search and of GitHub search', async () => {
    const fake = web()
    const names = Array.from({ length: 252 }, (_, index) => `ext-${String(index).padStart(3, '0')}`)
    // npm pages by 250 with `from`; a search that found 252 takes a second page.
    serveNpmSearchPage(fake, 0, names.slice(0, 250), 252)
    serveNpmSearchPage(fake, 250, names.slice(250), 252)
    for (const name of names) {
      servePackage(fake, { name, repository: `https://gitlab.com/x/${name}` })
    }
    serveGitHubSearch(fake, [
      [serveRepository(fake, { owner: 'o', name: 'gh-d' })],
      [serveRepository(fake, { owner: 'o', name: 'gh-e' })],
    ])

    const ids = (await build(fake)).entries.map((entry) => entry.id)

    expect(ids).toEqual([...names, 'gh-d', 'gh-e'])
  })

  it('stops reading npm search at an empty page, and fails a search short of its total', async () => {
    const fake = web()
    serveNpmSearchPage(fake, 0, [], 900)
    serveGitHubSearch(fake, [[]])

    await expect(build(fake)).rejects.toThrow('npm search returned 0 of the 900 packages it found.')
    expect(fake.requests.filter(({ url }) => url.includes('/-/v1/search'))).toHaveLength(1)
  })

  it.each([
    [
      'an invalid manifest',
      { manifest: { manifestVersion: 1, id: 'x' } },
      'openwaggle.extension.json is invalid (name: is missing; version: is missing; sdk: is missing; …)',
    ],
    [
      'a manifest that is not JSON',
      { manifest: '{"id":' },
      'openwaggle.extension.json is not JSON',
    ],
    ['no manifest', { manifest: null }, 'has no openwaggle.extension.json in its tarball'],
    ['no repository', { repository: undefined }, 'has no repository in package.json'],
    [
      'a repository that is no address',
      { repository: 'not a repository' },
      'has no repository in package.json',
    ],
    [
      'the keyword only in an older version',
      { keywords: ['openwaggle'] },
      'does not have the openwaggle-extension keyword',
    ],
  ])('skips an npm package with %s, with a log line', async (_case, fixture, reason) => {
    const fake = web()
    serveNpmSearch(fake, ['bad-ext'])
    serveGitHubSearch(fake, [[]])
    servePackage(fake, { name: 'bad-ext', ...fixture })

    expect((await build(fake)).entries).toEqual([])
    expect(fake.lines).toContain(`Skipped npm package bad-ext: ${reason}.`)
  })

  // Round-3 review: a manifest's text reached the list with bidi overrides and controls.
  it('strips control and bidirectional characters from the name, description and author', async () => {
    const fake = web()
    serveNpmSearch(fake, [])
    serveGitHubSearch(fake, [
      [
        serveRepository(fake, {
          owner: 'o',
          name: 'tricky',
          manifest: manifest('tricky', {
            name: 'Safe\u202Etxt.exe',
            description: 'One\ntwo\u0007',
          }),
        }),
      ],
    ])

    const [listed] = (await build(fake)).entries

    expect(listed).toMatchObject({ name: 'Safetxt.exe', description: 'One two', author: 'o' })
  })

  it('skips a repository without a valid manifest, with a log line', async () => {
    const fake = web()
    serveNpmSearch(fake, [])
    serveGitHubSearch(fake, [
      [
        serveRepository(fake, { owner: 'o', name: 'none', manifest: null }),
        serveRepository(fake, { owner: 'o', name: 'bad', manifest: manifest('BAD ID') }),
      ],
    ])

    expect((await build(fake)).entries).toEqual([])
    expect(fake.lines).toContain(
      'Skipped GitHub repository o/none: has no openwaggle.extension.json on its default branch.',
    )
    expect(
      fake.lines.find((line) => line.startsWith('Skipped GitHub repository o/bad:')),
    ).toContain('openwaggle.extension.json is invalid (id:')
  })

  it('lists an id once, from npm over git, then from the first published', async () => {
    const fake = web()
    serveNpmSearch(fake, ['vault-new', 'vault-old'])
    servePackage(fake, {
      name: 'vault-new',
      manifest: manifest('vault'),
      created: '2026-09-01T00:00:00.000Z',
      repository: 'gitlab:a/new',
    })
    servePackage(fake, {
      name: 'vault-old',
      manifest: manifest('vault'),
      created: '2026-02-01T00:00:00.000Z',
      repository: 'gitlab:a/old',
    })
    serveGitHubSearch(fake, [
      [serveRepository(fake, { owner: 'a', name: 'vault-git', manifest: manifest('vault') })],
    ])

    const { entries } = await build(fake)

    expect(entries.map((entry) => entry.source)).toEqual([
      { kind: 'npm', packageName: 'vault-old' },
    ])
    expect(fake.lines).toEqual(
      expect.arrayContaining([
        'Listed vault once, from npm package vault-old; left out npm package vault-new.',
        'Listed vault once, from npm package vault-old; left out git https://github.com/a/vault-git.git.',
      ]),
    )
  })

  it('removes what the block list names, by id, npm package or repository, with the reason', async () => {
    const fake = web()
    serveNpmSearch(fake, ['by-id', 'by-npm', 'kept'])
    for (const name of ['by-id', 'by-npm', 'kept']) {
      servePackage(fake, { name, repository: `https://gitlab.com/g/${name}` })
    }
    serveGitHubSearch(fake, [[serveRepository(fake, { owner: 'Evil', name: 'repo' })]])

    const { entries } = await build(fake, [
      { id: 'by-id', reason: 'Malware.' },
      { npm: 'by-npm', reason: 'Typosquat.' },
      { repository: 'git@github.com:evil/repo.git', reason: 'Steals tokens.' },
    ])

    expect(entries.map((entry) => entry.id)).toEqual(['kept'])
    expect(fake.lines).toEqual(
      expect.arrayContaining([
        'Blocked by-id (npm package by-id): Malware.',
        'Blocked by-npm (npm package by-npm): Typosquat.',
        'Blocked repo (git https://github.com/Evil/repo.git): Steals tokens.',
      ]),
    )
  })

  it('has no stars off GitHub, none for a missing repository, and zero downloads for a new package', async () => {
    const fake = web()
    serveNpmSearch(fake, ['on-gitlab', 'gone-repo'])
    servePackage(fake, {
      name: 'on-gitlab',
      repository: 'https://gitlab.com/g/on-gitlab',
      downloads: null,
    })
    servePackage(fake, { name: 'gone-repo', repository: 'github:ghost/gone' })
    fake.on('https://api.github.com/repos/ghost/gone', () =>
      json({ message: 'Not Found' }, { status: 404 }),
    )
    serveGitHubSearch(fake, [[]])

    const facts = (await build(fake)).entries.map(({ id, stars, monthlyDownloads }) => ({
      id,
      stars,
      monthlyDownloads,
    }))

    expect(facts).toEqual([
      { id: 'gone-repo', stars: null, monthlyDownloads: 42 },
      { id: 'on-gitlab', stars: null, monthlyDownloads: 0 },
    ])
  })

  it('takes stars from the search results when the npm package lives in a found repository', async () => {
    const fake = web()
    serveNpmSearch(fake, ['twin'])
    servePackage(fake, {
      name: 'twin',
      manifest: manifest('twin-npm'),
      repository: 'https://github.com/Tw/Twin',
    })
    serveGitHubSearch(fake, [[serveRepository(fake, { owner: 'tw', name: 'twin', stars: 99 })]])

    const { entries } = await build(fake)

    expect(entries.find((entry) => entry.id === 'twin-npm')?.stars).toBe(99)
    expect(fake.requests.some(({ url }) => url.includes('/repos/Tw/Twin'))).toBe(false)
  })

  it('links a package in a monorepo folder to that folder', async () => {
    const fake = web()
    serveNpmSearch(fake, ['@acme/tool'])
    servePackage(fake, {
      name: '@acme/tool',
      manifest: manifest('acme-tool'),
      repository: {
        type: 'git',
        url: 'https://user:secret@github.com/acme/mono.git',
        directory: 'packages/tool',
      },
    })
    fake.on('https://api.github.com/repos/acme/mono', () =>
      json({ message: 'Not Found' }, { status: 404 }),
    )
    serveGitHubSearch(fake, [[]])

    const [entry] = (await build(fake)).entries

    expect(entry?.repository).toBe('https://github.com/acme/mono/tree/HEAD/packages/tool')
  })
})
