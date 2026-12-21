import { describe, expect, it } from 'vitest'
import { runExtensionList } from '../extensions-list'
import { manifest } from './extensions-list-fixtures'
import {
  FakeWeb,
  GITHUB_SEARCH,
  json,
  LIST_URL,
  serveEndpoint,
  serveGitHubSearch,
  repositoryItem,
  serveNpmSearch,
  serveNpmSearchPage,
  servePackage,
} from './extensions-list-test-support'

const TOKEN = 'extensions-list-token'
const EMPTY_BLOCK_LIST = '{"blocked": []}'

function run(
  fake: FakeWeb,
  overrides: { token?: string; dryRun?: boolean; blockList?: string; allowDrop?: boolean } = {},
) {
  const { token = TOKEN, dryRun = false, blockList = EMPTY_BLOCK_LIST } = overrides
  return runExtensionList({
    ...fake.options({
      GITHUB_TOKEN: 'workflow-token',
      EXTENSIONS_LIST_TOKEN: token,
      ...(overrides.allowDrop === true ? { EXTENSIONS_LIST_ALLOW_DROP: '1' } : {}),
    }),
    dryRun,
    blockList,
  })
}

/** A published list of npm packages on GitLab, `ext-0` to `ext-<count - 1>`. */
function publishedList(count: number) {
  return {
    formatVersion: 1,
    generatedAt: '2026-12-21T06:00:00.000Z',
    entries: Array.from({ length: count }, (_, index) => ({
      id: `ext-${String(index)}`,
      name: `Extension ${String(index)}`,
      description: null,
      author: 'ann',
      category: 'workflow',
      version: '1.0.0',
      source: { kind: 'npm', packageName: `ext-${String(index)}` },
      repository: `https://gitlab.com/ann/ext-${String(index)}`,
      stars: null,
      monthlyDownloads: 10,
      updatedAt: '2026-12-01T00:00:00.000Z',
      publishedAt: '2026-06-01T00:00:00.000Z',
      label: null,
    })),
  }
}

/** Serves the first `count` of {@link publishedList}'s packages, found by npm search. */
function serveFirstPackages(fake: FakeWeb, count: number) {
  const names = Array.from({ length: count }, (_, index) => `ext-${String(index)}`)
  serveNpmSearch(fake, names)
  serveGitHubSearch(fake, [[]])
  for (const name of names) {
    servePackage(fake, { name, repository: `https://gitlab.com/ann/${name}` })
  }
}

function oneGitLabPackage(
  fake: FakeWeb,
  overrides: Partial<Parameters<typeof servePackage>[1]> = {},
) {
  serveNpmSearch(fake, ['kanban'])
  serveGitHubSearch(fake, [[]])
  servePackage(fake, { name: 'kanban', repository: 'gitlab:ann/kanban', ...overrides })
}

function puts(fake: FakeWeb) {
  return fake.requests.filter(({ init }) => init.method === 'PUT')
}

/** The list the run published. */
function published(fake: FakeWeb) {
  const body = puts(fake)[0]?.init.body
  if (typeof body !== 'string') throw new Error('expected a published list')
  return JSON.parse(body)
}

describe('runExtensionList', () => {
  it('does nothing, and succeeds, without the token', async () => {
    const fake = new FakeWeb()

    await run(fake, { token: ' ' })

    expect(fake.requests).toEqual([])
    expect(fake.lines).toEqual([
      '::notice::EXTENSIONS_LIST_TOKEN is not set; skipping the extension list.',
    ])
  })

  it('publishes the list with PUT and the bearer token', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake, undefined, () => json({ stored: 1 }))
    oneGitLabPackage(fake)

    await run(fake)

    const [put] = puts(fake)
    expect(put?.url).toBe(LIST_URL)
    expect(new Headers(put?.init.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`)
    expect(published(fake)).toMatchObject({
      formatVersion: 1,
      entries: [{ id: 'kanban', source: { kind: 'npm', packageName: 'kanban' } }],
    })
    expect(fake.lines).toContain('Published 1 extensions: {"stored":1}')
  })

  it('warns and succeeds when the endpoint is not configured', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake, undefined, () =>
      json({ skipped: 'EXTENSIONS_KV is not bound' }, { status: 503 }),
    )
    oneGitLabPackage(fake)

    await run(fake)

    expect(fake.lines).toContain(
      '::warning::The endpoint stored nothing: EXTENSIONS_KV is not bound.',
    )
  })

  it('fails when the endpoint refuses the list', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake, undefined, () => json({ error: 'invalid token' }, { status: 401 }))
    oneGitLabPackage(fake)

    await expect(run(fake)).rejects.toThrow(
      '/api/v1/extensions answered 401: {"error":"invalid token"}',
    )
  })

  it('prints the list on a dry run and publishes nothing', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake)
    oneGitLabPackage(fake)

    await run(fake, { dryRun: true, token: '' })

    expect(puts(fake)).toEqual([])
    expect(JSON.parse(fake.lines.at(-1) ?? '')).toMatchObject({ entries: [{ id: 'kanban' }] })
  })

  it('fails without publishing when a search fails', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake)
    serveNpmSearch(fake, [])
    fake.on(GITHUB_SEARCH, () => json({ message: 'Server Error' }, { status: 502 }))

    await expect(run(fake)).rejects.toThrow('answered 502')
    expect(puts(fake)).toEqual([])
  })

  it('fails without publishing when npm search returns fewer packages than it found', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake)
    serveNpmSearchPage(fake, 0, ['kanban'], 2)
    serveGitHubSearch(fake, [[]])
    servePackage(fake, { name: 'kanban', repository: 'gitlab:ann/kanban' })

    await expect(run(fake)).rejects.toThrow('npm search returned 1 of the 2 packages it found.')
    expect(puts(fake)).toEqual([])
  })

  it('fails without publishing when GitHub search returns incomplete results', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake)
    serveNpmSearch(fake, [])
    fake.on(GITHUB_SEARCH, () =>
      json({
        total_count: 1,
        incomplete_results: true,
        items: [repositoryItem({ owner: 'o', name: 'a' })],
      }),
    )

    await expect(run(fake)).rejects.toThrow('GitHub repository search returned incomplete results.')
    expect(puts(fake)).toEqual([])
  })

  // Round-3 review: a search that answered less than it should published a shorter list.
  it.each([
    ['loses 3 of 10 published entries', 7, EMPTY_BLOCK_LIST, false, 'fails'],
    ['loses 2 of 10, under the floor of 3', 8, EMPTY_BLOCK_LIST, false, 'publishes'],
    [
      'loses 3 of 10 that the block list names',
      7,
      '{"blocked": [{"id": "ext-7", "reason": "x"}, {"npm": "ext-8", "reason": "x"}, {"repository": "https://gitlab.com/ann/ext-9", "reason": "x"}]}',
      false,
      'publishes',
    ],
    ['loses 3 of 10 with EXTENSIONS_LIST_ALLOW_DROP=1', 7, EMPTY_BLOCK_LIST, true, 'publishes'],
  ])('when the new list %s, %s', async (_case, found, blockList, allowDrop, outcome) => {
    const fake = new FakeWeb()
    serveEndpoint(fake, publishedList(10))
    serveFirstPackages(fake, found)

    if (outcome === 'fails') {
      await expect(run(fake, { blockList, allowDrop })).rejects.toThrow(
        'The new list drops 3 of the 10 published extensions that the block list does not name (ext-7, ext-8, ext-9); publishing nothing.',
      )
      expect(puts(fake)).toEqual([])
      return
    }
    await run(fake, { blockList, allowDrop })
    expect(published(fake).entries).toHaveLength(found)
  })

  // Round-4 review: an unreadable published list let a run drop entries the drop check never saw.
  it.each([
    ['answers 500', () => new Response('down', { status: 500 }), `${LIST_URL} answered 500: down`],
    ['is not a list', () => json({ formatVersion: 9 }), 'formatVersion'],
  ])('fails without publishing when the published list %s', async (_case, answer, reason) => {
    const fake = new FakeWeb()
    fake.on(LIST_URL, (init) => (init.method === 'PUT' ? json({ stored: 1 }) : answer()))
    oneGitLabPackage(fake)

    await expect(run(fake)).rejects.toThrow(
      /^The published list could not be read \(.*\); publishing nothing\.$/u,
    )
    await expect(run(fake)).rejects.toThrow(reason)
    expect(puts(fake)).toEqual([])
  })

  it('publishes without an unreadable published list with EXTENSIONS_LIST_ALLOW_DROP=1', async () => {
    const fake = new FakeWeb()
    fake.on(LIST_URL, (init) =>
      init.method === 'PUT' ? json({ stored: 1 }) : new Response('down', { status: 500 }),
    )
    oneGitLabPackage(fake)

    await run(fake, { allowDrop: true })

    expect(published(fake).entries).toMatchObject([{ id: 'kanban' }])
    expect(fake.lines).toContain(
      `::warning::The published list could not be read (${LIST_URL} answered 500: down); building without it (EXTENSIONS_LIST_ALLOW_DROP=1).`,
    )
  })

  it('fails on a block list it cannot read, before reading anything', async () => {
    const fake = new FakeWeb()

    await expect(run(fake, { blockList: '{"blocked": [{"id": "x"}]}' })).rejects.toThrow(
      'each entry one of id, npm or repository with a reason',
    )
    expect(fake.requests).toEqual([])
  })

  it('keeps the published entry of a package npm cannot serve this run', async () => {
    const fake = new FakeWeb()
    const previous = {
      formatVersion: 1,
      generatedAt: '2026-12-21T06:00:00.000Z',
      entries: [
        {
          id: 'kanban',
          name: 'Kanban',
          description: null,
          author: 'ann',
          category: 'workflow',
          version: '1.1.0',
          source: { kind: 'npm', packageName: 'kanban' },
          repository: 'https://gitlab.com/ann/kanban',
          stars: null,
          monthlyDownloads: 10,
          updatedAt: '2026-12-01T00:00:00.000Z',
          publishedAt: '2026-06-01T00:00:00.000Z',
          label: null,
        },
      ],
    }
    serveEndpoint(fake, previous)
    serveNpmSearch(fake, ['kanban', 'new-one'])
    serveGitHubSearch(fake, [[]])
    fake.on('https://registry.npmjs.org/kanban', () => new Response('busy', { status: 503 }))
    fake.on('https://registry.npmjs.org/new-one', () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })
    })

    await run(fake)

    expect(published(fake).entries).toEqual(previous.entries)
    expect(fake.lines).toEqual(
      expect.arrayContaining([
        '::warning::Could not read npm package kanban (https://registry.npmjs.org/kanban answered 503: busy); kept its published entry.',
        '::warning::Could not read npm package new-one (https://registry.npmjs.org/new-one could not be read (fetch failed: ECONNRESET)); left it out this run.',
      ]),
    )
  })

  it('leaves out a package whose tarball is not the one the registry lists', async () => {
    const fake = new FakeWeb()
    serveEndpoint(fake)
    serveNpmSearch(fake, ['kanban'])
    serveGitHubSearch(fake, [[]])
    const served = servePackage(fake, {
      name: 'kanban',
      repository: 'gitlab:ann/kanban',
      manifest: manifest('kanban'),
    })
    fake.on(served.tarballUrl, () => new Response('tampered'))

    await run(fake)

    expect(published(fake).entries).toEqual([])
    expect(fake.lines.some((line) => line.includes('does not match its integrity'))).toBe(true)
  })
})
