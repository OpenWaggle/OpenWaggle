import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPage } from '@shared/types/change-request-hosted'
import type {
  ChangeRequestHostList,
  ChangeRequestListQuery,
} from '@shared/types/change-request-page'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as platformFileAccess from '../../../adapters/platform-file-access'
import {
  bumpChangeRequestCredentialEpoch,
  CHANGE_REQUEST_LIST_CACHE_FILE,
  changeRequestCredentialEpoch,
  registerChangeRequestSnapshotInvalidator,
} from '../../../session-host/change-request-page-sources'
import { createChangeRequestListSnapshotStore } from '../change-request-list-snapshot-store'
import { readReviewFigure } from '../change-request-page-figure'
import { listChangeRequestsForWindow } from '../change-request-page-list'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'
import { SOURCE } from './change-request-page-synced-fixtures'

/*
 * Snapshot cache concurrency and invalidation regression tests (#702 Round 2):
 * - 3 concurrent cold `readCached` calls share one disk load and all receive persisted rows
 * - cold `rememberFigure` merges with existing disk entries instead of truncating `mine`/`involved`
 * - in-flight live list/figure reads started before a credential bump never persist stale rows
 * - `bumpChangeRequestCredentialEpoch` serializes disk removal onto `writeTail`
 * - `hasMissingSourceHead` protects `draft` TanStack Source rows with filled heads
 */

const tempDirs: string[] = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-pr-cache-conc-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const REVIEW_QUERY: ChangeRequestListQuery = {
  view: 'review-requested',
  state: 'open',
  filters: {},
}
const MINE_QUERY: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {} }
const INVOLVED_QUERY: ChangeRequestListQuery = { view: 'involved', state: 'open', filters: {} }

function hostPart(number: number, title: string) {
  const part: ChangeRequestHostList = {
    provider: 'github',
    host: 'github.com',
    scope: 'host',
    capabilities: {
      listStates: ['open'],
      hostWideList: true,
      hostListFilters: [],
      checks: false,
      draftRequests: false,
      labels: false,
    },
    outcome: {
      ok: true,
      value: {
        items: [{ ...row(number, REPOSITORY, { title }), projectPath: null }],
        nextCursor: null,
      },
    },
  }
  return part
}

function sourceDraftPart(headCommit: string | null) {
  const part: ChangeRequestHostList = {
    provider: 'tanstack-source',
    host: SOURCE.host,
    scope: 'host',
    capabilities: {
      listStates: ['open'],
      hostWideList: true,
      hostListFilters: [],
      checks: false,
      draftRequests: false,
      labels: false,
    },
    outcome: {
      ok: true,
      value: {
        items: [{ ...row(42, SOURCE, { state: 'draft', headCommit }), projectPath: null }],
        nextCursor: null,
      },
    },
  }
  return part
}

describe('Pull requests snapshot concurrency, merging, and epoch fences', () => {
  it('shares one disk load across 3 concurrent cold readCached calls so all receive persisted entries', async () => {
    const dir = makeTempDir()
    const seed = createChangeRequestListSnapshotStore({ directory: () => dir, now: () => 10_000 })
    seed.rememberHostList('review-requested', 'open', hostPart(1, 'Review PR'))
    seed.rememberHostList('mine', 'open', hostPart(2, 'Mine PR'))
    seed.rememberHostList('involved', 'open', hostPart(3, 'Involved PR'))
    await seed.flush()

    const raw = fs.readFileSync(path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE), 'utf8')
    let releaseRead: (text: string | undefined) => void = () => {}
    const pending = new Promise<string | undefined>((resolve) => {
      releaseRead = resolve
    })
    const spy = vi
      .spyOn(platformFileAccess, 'fileTextIfPresent')
      .mockReturnValue(Effect.promise(() => pending))

    const cold = createChangeRequestListSnapshotStore({ directory: () => dir, now: () => 15_000 })
    const { backend: base } = pageBackend([
      fakeDriver({}, { listStates: ['open'], hostWideList: true }),
    ])
    const backend = { ...base, listSnapshot: cold }

    const calls = Promise.all([
      listChangeRequestsForWindow(REVIEW_QUERY, backend, { cached: true }),
      listChangeRequestsForWindow(MINE_QUERY, backend, { cached: true }),
      listChangeRequestsForWindow(INVOLVED_QUERY, backend, { cached: true }),
    ])
    releaseRead(raw)
    const [review, mine, involved] = await calls

    expect(spy).toHaveBeenCalledTimes(1)
    expect(review.hosts).toHaveLength(1)
    expect(mine.hosts).toHaveLength(1)
    expect(involved.hosts).toHaveLength(1)
  })

  it('merges cold rememberFigure writes with existing disk entries instead of wiping mine and involved', async () => {
    const dir = makeTempDir()
    const previous = createChangeRequestListSnapshotStore({
      directory: () => dir,
      now: () => 10_000,
    })
    previous.rememberHostList('mine', 'open', hostPart(2, 'Persisted mine'))
    previous.rememberHostList('involved', 'open', hostPart(3, 'Persisted involved'))
    await previous.flush()

    // Relaunched store receives Sidebar figure before any readCached runs.
    const relaunched = createChangeRequestListSnapshotStore({
      directory: () => dir,
      now: () => 20_000,
    })
    relaunched.rememberFigure(hostPart(1, 'Fresh review figure'), true)
    await relaunched.flush()

    // Reload from disk in a third store to verify disk still holds all 3 views.
    const verified = createChangeRequestListSnapshotStore({
      directory: () => dir,
      now: () => 25_000,
    })
    const { backend: base } = pageBackend([
      fakeDriver({}, { listStates: ['open'], hostWideList: true }),
    ])
    const backend = { ...base, listSnapshot: verified }

    const [review, mine, involved] = await Promise.all([
      listChangeRequestsForWindow(REVIEW_QUERY, backend, { cached: true }),
      listChangeRequestsForWindow(MINE_QUERY, backend, { cached: true }),
      listChangeRequestsForWindow(INVOLVED_QUERY, backend, { cached: true }),
    ])
    expect(review.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: { items: [expect.objectContaining({ number: 1 })] },
    })
    expect(mine.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: { items: [expect.objectContaining({ number: 2 })] },
    })
    expect(involved.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: { items: [expect.objectContaining({ number: 3 })] },
    })
  })

  it('drops in-flight list and figure results that started before a credential epoch bump', async () => {
    const dir = makeTempDir()
    let epoch = 0
    let markListStarted = () => {}
    let markFigureStarted = () => {}
    const listStarted = new Promise<void>((resolve) => {
      markListStarted = resolve
    })
    const figureStarted = new Promise<void>((resolve) => {
      markFigureStarted = resolve
    })
    let releaseList: (value: ChangeRequestOutcome<ChangeRequestPage>) => void = () => {}
    let releaseFigure: (value: ChangeRequestOutcome<ChangeRequestPage>) => void = () => {}
    const driver = fakeDriver(
      {
        listInvolvingViewer: vi.fn((input) => {
          if (input.involvement === 'mine') {
            return new Promise<ChangeRequestOutcome<ChangeRequestPage>>((resolve) => {
              releaseList = resolve
              markListStarted()
            })
          }
          return new Promise<ChangeRequestOutcome<ChangeRequestPage>>((resolve) => {
            releaseFigure = resolve
            markFigureStarted()
          })
        }),
      },
      { listStates: ['open'], hostWideList: true },
    )
    const store = createChangeRequestListSnapshotStore({
      directory: () => dir,
      credentialEpoch: () => epoch,
      now: () => 30_000,
    })
    const { backend: base } = pageBackend([driver])
    const backend = { ...base, listSnapshot: store }

    const listPromise = listChangeRequestsForWindow(MINE_QUERY, backend)
    const figurePromise = readReviewFigure(backend)
    await Promise.all([listStarted, figureStarted])

    // Credentials change while both provider reads are still in flight.
    epoch = 1
    store.invalidate()

    releaseList(
      ok({ items: [row(8, REPOSITORY, { title: 'Old account mine' })], nextCursor: null }),
    )
    releaseFigure(
      ok({ items: [row(9, REPOSITORY, { title: 'Old account review' })], nextCursor: null }),
    )
    await Promise.all([listPromise, figurePromise])
    await store.flush()

    expect(await listChangeRequestsForWindow(MINE_QUERY, backend, { cached: true })).toEqual({
      hosts: [],
    })
    expect(await listChangeRequestsForWindow(REVIEW_QUERY, backend, { cached: true })).toEqual({
      hosts: [],
    })
    expect(store.freshFigureHostList({ provider: 'github', host: 'github.com' })).toBeNull()
    expect(fs.existsSync(path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE))).toBe(false)
  })

  it('serializes disk removal on bumpChangeRequestCredentialEpoch after an in-flight write', async () => {
    const dir = makeTempDir()
    const cacheFile = path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE)
    const realWrite = platformFileAccess.writeFileAtomically
    let releaseWrite: () => void = () => {}
    const writeStarted = new Promise<void>((resolve) => {
      vi.spyOn(platformFileAccess, 'writeFileAtomically').mockImplementation((file, text, opts) =>
        Effect.promise(async () => {
          resolve()
          await new Promise<void>((done) => {
            releaseWrite = done
          })
        }).pipe(Effect.andThen(realWrite(file, text, opts))),
      )
    })

    const baseEpoch = changeRequestCredentialEpoch()
    const store = createChangeRequestListSnapshotStore({
      directory: () => dir,
      credentialEpoch: () => changeRequestCredentialEpoch() - baseEpoch,
      now: () => 40_000,
    })
    const release = registerChangeRequestSnapshotInvalidator(store.invalidate)
    try {
      store.rememberHostList('mine', 'open', hostPart(11, 'Before token rotation'))
      await writeStarted

      // Credential bumps while writeFileAtomically is mid-flight; removal chains onto writeTail.
      bumpChangeRequestCredentialEpoch()
      releaseWrite()
      await store.flush()

      expect(fs.existsSync(cacheFile)).toBe(false)
    } finally {
      release()
    }
  })

  it('does not overwrite an in-memory or cold on-disk snapshot with a Source row missing headCommit', async () => {
    const dir = makeTempDir()
    let seedTime = 10_000
    const seed = createChangeRequestListSnapshotStore({
      directory: () => dir,
      now: () => seedTime,
    })
    seed.rememberHostList('review-requested', 'open', sourceDraftPart('abc123'))
    seedTime = 15_000
    seed.rememberFigure(sourceDraftPart(null), true, { githubConnected: true })
    await seed.flush()

    // Cold relaunched store receives figure with missing headCommit before loading disk.
    const cold = createChangeRequestListSnapshotStore({ directory: () => dir, now: () => 20_000 })
    cold.rememberFigure(sourceDraftPart(null), true, { githubConnected: true })
    await cold.flush()

    const cached = await cold.readCached(REVIEW_QUERY, [
      { provider: 'tanstack-source', host: SOURCE.host },
    ])
    expect(cached.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: { items: [expect.objectContaining({ number: 42, headCommit: 'abc123' })] },
    })
  })
})
