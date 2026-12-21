import type { ExtensionDirectory } from '@shared/extensions-directory/contract'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'
import {
  type CachedExtensionDirectory,
  ExtensionDirectoryRepository,
} from '../../ports/extension-directory-repository'
import {
  EXTENSION_DIRECTORY_FRESH_MS,
  type ExtensionDirectoryFetchMode,
  readExtensionDirectory,
} from '../extension-directory-service'

const NOW = Date.parse('2026-12-21T12:00:00Z')

function list(id: string) {
  const directory: ExtensionDirectory = {
    formatVersion: 1,
    generatedAt: '2026-12-21T09:00:00Z',
    entries: [
      {
        id,
        name: id,
        description: null,
        author: 'someone',
        category: 'workflow',
        version: '1.0.0',
        source: { kind: 'npm', packageName: id },
        repository: `https://github.com/someone/${id}`,
        stars: 1,
        monthlyDownloads: 2,
        updatedAt: '2026-12-20T00:00:00Z',
        publishedAt: '2026-01-01T00:00:00Z',
        label: null,
      },
    ],
  }
  return JSON.stringify(directory)
}

interface Sources {
  published?: string | Error
  cache?: CachedExtensionDirectory | Error | null
  snapshot?: string | null
  override?: string | null
}

function run(sources: Sources, fetch: ExtensionDirectoryFetchMode = 'when-stale') {
  const written: CachedExtensionDirectory[] = []
  let fetches = 0
  const repository = ExtensionDirectoryRepository.of({
    fetchPublished: () => {
      fetches += 1
      const published = sources.published ?? new Error('offline')
      return published instanceof Error ? Effect.fail(published) : Effect.succeed(published)
    },
    readCache: () =>
      sources.cache instanceof Error
        ? Effect.fail(sources.cache)
        : Effect.succeed(sources.cache ?? null),
    writeCache: (cache) =>
      Effect.sync(() => {
        written.push(cache)
      }),
    readSnapshot: () => Effect.succeed(sources.snapshot ?? null),
    readOverride: () => Effect.succeed(sources.override ?? null),
  })
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW)
      return yield* readExtensionDirectory({ fetch })
    }).pipe(
      Effect.provide(Layer.succeed(ExtensionDirectoryRepository, repository)),
      Effect.provide(TestClock.layer()),
    ),
  ).then((view) => ({ view, written, fetches }))
}

const ids = (view: { directory: ExtensionDirectory }) => view.directory.entries.map((e) => e.id)

describe('readExtensionDirectory', () => {
  it('fetches the published list and keeps it on disk', async () => {
    const { view, written } = await run({ published: list('fresh') })
    expect(ids(view)).toEqual(['fresh'])
    expect(view).toMatchObject({ origin: 'published', fetchedAt: NOW, refreshError: null })
    expect(written).toEqual([{ text: list('fresh'), fetchedAt: NOW }])
  })

  it('shows a copy fetched within the hour without fetching again', async () => {
    const cache = { text: list('kept'), fetchedAt: NOW - EXTENSION_DIRECTORY_FRESH_MS + 1 }
    const { view, fetches } = await run({ published: list('fresh'), cache })
    expect(ids(view)).toEqual(['kept'])
    expect(view.origin).toBe('cache')
    expect(fetches).toBe(0)
  })

  it.each([
    [
      'an hour old',
      { text: list('kept'), fetchedAt: NOW - EXTENSION_DIRECTORY_FRESH_MS },
      'when-stale',
    ],
    ['asked to refresh', { text: list('kept'), fetchedAt: NOW }, 'always'],
    // Round-3 review: a copy stamped in the future (a clock set back) stopped every fetch.
    ['fetched after now', { text: list('kept'), fetchedAt: NOW + 1 }, 'when-stale'],
  ] as const)('fetches again when the copy is %s', async (_name, cache, fetch) => {
    const { view, fetches } = await run({ published: list('fresh'), cache }, fetch)
    expect(ids(view)).toEqual(['fresh'])
    expect(fetches).toBe(1)
  })

  it('falls back to the kept copy, with the reason, when openwaggle.ai cannot be reached', async () => {
    const cache = { text: list('kept'), fetchedAt: NOW - 2 * EXTENSION_DIRECTORY_FRESH_MS }
    const { view } = await run({ published: new Error('Could not reach openwaggle.ai'), cache })
    expect(ids(view)).toEqual(['kept'])
    expect(view).toMatchObject({ origin: 'cache', refreshError: 'Could not reach openwaggle.ai' })
  })

  it.each([
    ['no copy was kept', null],
    ['the kept copy cannot be read', new Error('EACCES')],
    ['the kept copy is not a list', { text: '{"formatVersion":9}', fetchedAt: NOW }],
  ])('falls back to the shipped copy when %s', async (_name, cache) => {
    const { view } = await run({ cache, snapshot: list('shipped') }, 'always')
    expect(ids(view)).toEqual(['shipped'])
    expect(view).toMatchObject({ origin: 'snapshot', fetchedAt: null, refreshError: 'offline' })
  })

  // Short review 2 of #675: the read Browse makes when shown fetched whenever the copy was stale.
  it.each([
    ['an hour old', { text: list('kept'), fetchedAt: NOW - EXTENSION_DIRECTORY_FRESH_MS }, 'kept'],
    ['fetched after now', { text: list('kept'), fetchedAt: NOW + 1 }, 'kept'],
    ['missing', null, 'shipped'],
  ] as const)('never fetches with fetch never when the copy is %s', async (_name, cache, shown) => {
    const { view, fetches } = await run(
      { published: list('fresh'), cache, snapshot: list('shipped') },
      'never',
    )
    expect(ids(view)).toEqual([shown])
    expect(view.refreshError).toBeNull()
    expect(fetches).toBe(0)
  })

  it('never shows a published list it cannot read', async () => {
    const { view, written } = await run({
      published: '{"entries":"nope"}',
      snapshot: list('shipped'),
    })
    expect(ids(view)).toEqual(['shipped'])
    expect(view.refreshError).toMatch(/cannot read/)
    expect(written).toEqual([])
  })

  it('shows an empty list when no copy exists at all', async () => {
    const { view } = await run({})
    expect(view.directory.entries).toEqual([])
    expect(view.origin).toBe('snapshot')
  })

  it('uses an automation override in place of every other source', async () => {
    const { view, fetches } = await run({ override: list('fixture'), published: list('fresh') })
    expect(ids(view)).toEqual(['fixture'])
    expect(view.origin).toBe('override')
    expect(fetches).toBe(0)
  })

  it('refuses an automation override that is not a list', async () => {
    await expect(run({ override: '[]' })).rejects.toThrow(/automation extension list/)
  })
})
