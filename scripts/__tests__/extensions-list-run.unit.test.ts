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
  serveNpmSearch,
  servePackage,
} from './extensions-list-test-support'

const TOKEN = 'extensions-list-token'
const EMPTY_BLOCK_LIST = '{"blocked": []}'

function run(
  fake: FakeWeb,
  overrides: { token?: string; dryRun?: boolean; blockList?: string } = {},
) {
  const { token = TOKEN, dryRun = false, blockList = EMPTY_BLOCK_LIST } = overrides
  return runExtensionList({
    ...fake.options({ GITHUB_TOKEN: 'workflow-token', EXTENSIONS_LIST_TOKEN: token }),
    dryRun,
    blockList,
  })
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
