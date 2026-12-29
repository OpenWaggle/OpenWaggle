import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPage } from '@shared/types/change-request-hosted'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CHANGE_REQUEST_LIST_CACHE_FILE,
  createChangeRequestListSnapshotStore,
} from '../change-request-list-snapshot-store'
import type { ChangeRequestPageBackend } from '../change-request-page-backend'
import { readReviewFigure } from '../change-request-page-figure'
import { listChangeRequestsForWindow } from '../change-request-page-list'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'
import {
  HOSTS,
  SOURCE,
  githubDriver,
  headsOf,
  openList,
  sourceDriver,
} from './change-request-page-synced-fixtures'

/*
 * Fast Pull requests page Host behaviors (#702): persisted last-known list cache, figure-to-list
 * cache reuse, credential epoch invalidation, parallel fresh refresh without sibling eviction,
 * single-host progressive reads with synced-head preservation, and parallel synced-head fill.
 */

const tempDirs: string[] = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-pr-cache-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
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

function withSnapshot(
  backend: ChangeRequestPageBackend,
  options: {
    readonly dir?: string | null
    readonly epoch?: () => number
    readonly now?: () => number
  } = {},
) {
  const listSnapshot = createChangeRequestListSnapshotStore({
    directory: () => options.dir ?? null,
    credentialEpoch: options.epoch ?? (() => 0),
    now: options.now ?? Date.now,
  })
  return { backend: { ...backend, listSnapshot }, listSnapshot }
}

describe('Pull requests Host snapshot cache and figure reuse', () => {
  it('persists last-known lists to disk (0600), reloads across instances, and filters to connected hosts', async () => {
    const dir = makeTempDir()
    const driver = fakeDriver(
      {
        listInvolvingViewer: vi.fn(async () =>
          ok({ items: [row(11, REPOSITORY, { title: 'Fast PR' })], nextCursor: null }),
        ),
      },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend: base } = pageBackend([driver], { ttlMs: 10_000 })
    const { backend, listSnapshot } = withSnapshot(base, { dir, now: () => 10_000 })

    await listChangeRequestsForWindow(MINE_QUERY, backend)
    await listSnapshot.flush()

    const cacheFile = path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE)
    expect(fs.existsSync(cacheFile)).toBe(true)
    if (process.platform !== 'win32') {
      expect(fs.statSync(cacheFile).mode & 0o777).toBe(0o600)
    }

    // A fresh store instance (simulating Host relaunch) serves the persisted snapshot without driver calls.
    const relaunchedDriver = fakeDriver(
      { listInvolvingViewer: vi.fn() },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend: relaunchedBase } = pageBackend([relaunchedDriver], { ttlMs: 10_000 })
    const { backend: relaunched } = withSnapshot(relaunchedBase, { dir, now: () => 20_000 })

    const cached = await listChangeRequestsForWindow(MINE_QUERY, relaunched, { cached: true })
    expect(cached.cachedAt).toBe(10_000)
    expect(cached.hosts).toHaveLength(1)
    expect(cached.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: { items: [expect.objectContaining({ number: 11, title: 'Fast PR' })] },
    })
    expect(relaunchedDriver.listInvolvingViewer).not.toHaveBeenCalled()

    // Disconnecting github.com prevents stale rows from being returned.
    const disconnectedBase = pageBackend([relaunchedDriver], { hosts: [] }).backend
    const { backend: disconnected } = withSnapshot(disconnectedBase, { dir, now: () => 20_000 })
    expect(await listChangeRequestsForWindow(MINE_QUERY, disconnected, { cached: true })).toEqual({
      hosts: [],
    })
  })

  it('invalidates cached snapshots when the credential epoch bumps and ignores corrupt files', async () => {
    const dir = makeTempDir()
    let epoch = 1
    const driver = fakeDriver(
      {
        listInvolvingViewer: vi.fn(async () =>
          ok({ items: [row(5, REPOSITORY)], nextCursor: null }),
        ),
      },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend: base } = pageBackend([driver])
    const { backend, listSnapshot } = withSnapshot(base, { dir, epoch: () => epoch })

    await listChangeRequestsForWindow(MINE_QUERY, backend)
    expect(
      (await listChangeRequestsForWindow(MINE_QUERY, backend, { cached: true })).hosts,
    ).toHaveLength(1)

    epoch = 2
    expect(await listChangeRequestsForWindow(MINE_QUERY, backend, { cached: true })).toEqual({
      hosts: [],
    })
    await listSnapshot.flush()

    // Corrupt file on disk is ignored cleanly.
    fs.writeFileSync(path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE), '{not valid json')
    const { backend: freshBackend } = withSnapshot(base, { dir })
    expect(await listChangeRequestsForWindow(MINE_QUERY, freshBackend, { cached: true })).toEqual({
      hosts: [],
    })
  })

  it('reuses a complete review figure read with zero extra API calls and bypasses it on fresh', async () => {
    const driver = fakeDriver(
      {
        listInvolvingViewer: vi.fn(async () =>
          ok({ items: [row(9, REPOSITORY, { title: 'Waiting review' })], nextCursor: null }),
        ),
      },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend: base } = pageBackend([driver], { ttlMs: 10_000 })
    const { backend } = withSnapshot(base, { now: () => 50_000 })

    const figure = await readReviewFigure(backend)
    expect(figure.count).toBe(1)
    expect(driver.listInvolvingViewer).toHaveBeenCalledTimes(1)

    // Opening the Pull requests page immediately after figure reuses the complete page (0 new calls).
    const listed = await listChangeRequestsForWindow(REVIEW_QUERY, backend)
    expect(driver.listInvolvingViewer).toHaveBeenCalledTimes(1)
    expect(listed.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: { items: [expect.objectContaining({ number: 9 })] },
    })

    // Explicit Refresh bypasses the figure seed and calls the driver fresh.
    await listChangeRequestsForWindow(REVIEW_QUERY, backend, { fresh: true })
    expect(driver.listInvolvingViewer).toHaveBeenCalledTimes(2)
  })

  it('keeps sibling views cached when Refresh runs review, mine and involved fresh in parallel', async () => {
    const driver = fakeDriver(
      {
        listInvolvingViewer: vi.fn(async (input) => {
          await new Promise((resolve) => setTimeout(resolve, 5))
          return ok({
            items: [row(input.involvement === 'mine' ? 2 : 1, REPOSITORY)],
            nextCursor: null,
          })
        }),
      },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend } = pageBackend([driver], { ttlMs: 60_000 })

    await Promise.all([
      listChangeRequestsForWindow(REVIEW_QUERY, backend, { fresh: true }),
      listChangeRequestsForWindow(MINE_QUERY, backend, { fresh: true }),
      listChangeRequestsForWindow(INVOLVED_QUERY, backend, { fresh: true }),
    ])
    expect(driver.listInvolvingViewer).toHaveBeenCalledTimes(3)

    // All three views must remain in the 60s cache instead of evicting one another.
    await Promise.all([
      listChangeRequestsForWindow(REVIEW_QUERY, backend),
      listChangeRequestsForWindow(MINE_QUERY, backend),
      listChangeRequestsForWindow(INVOLVED_QUERY, backend),
    ])
    expect(driver.listInvolvingViewer).toHaveBeenCalledTimes(3)
  })

  it('narrows to one host via options.host while keeping githubConnected for Source synced heads', async () => {
    const github = githubDriver()
    const source = sourceDriver(openList)
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    const answer = await listChangeRequestsForWindow(MINE_QUERY, backend, { host: SOURCE.host })

    expect(answer.hosts.map((part) => part.host)).toEqual([SOURCE.host])
    expect(github.listInvolvingViewer).not.toHaveBeenCalled()
    expect(await headsOf(Promise.resolve(answer))).toEqual(['aaa111', 'bbb222', 'ccc333'])
  })

  it('returns empty with zero driver calls when options.host names an unconfigured host', async () => {
    const github = githubDriver()
    const source = sourceDriver(openList)
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    const answer = await listChangeRequestsForWindow(MINE_QUERY, backend, {
      host: 'unconfigured.example',
    })

    expect(answer).toEqual({ hosts: [] })
    expect(github.listInvolvingViewer).not.toHaveBeenCalled()
    expect(source.listInvolvingViewer).not.toHaveBeenCalled()
    expect(source.list).not.toHaveBeenCalled()
  })

  it('fills cross-view Source synced heads when reusing a complete figure seed', async () => {
    // GitHub has nothing in review-requested, so figure leaves the Source row with headCommit: null.
    // Its GitHub twin may still live in mine/involved, so listChangeRequestsForWindow must fill heads.
    const github = fakeDriver(
      { listInvolvingViewer: vi.fn(async () => ok({ items: [], nextCursor: null })) },
      { listStates: ['open'], hostWideList: true },
    )
    const source = sourceDriver(openList, [row(1, SOURCE, { headCommit: null })])
    const { backend: base } = pageBackend([github, source], { hosts: HOSTS, ttlMs: 10_000 })
    const { backend } = withSnapshot(base, { now: () => 50_000 })

    await readReviewFigure(backend)
    expect(source.listInvolvingViewer).toHaveBeenCalledTimes(1)
    expect(source.list).not.toHaveBeenCalled()

    const listed = await listChangeRequestsForWindow(REVIEW_QUERY, backend)
    expect(source.listInvolvingViewer).toHaveBeenCalledTimes(1)
    expect(source.list).toHaveBeenCalledTimes(1)
    expect(await headsOf(Promise.resolve(listed))).toEqual(['aaa111'])
  })

  it('does not overwrite a complete snapshot with an incomplete figure read or filtered/limited query', async () => {
    let time = 10_000
    let pageCalls = 0
    const driver = fakeDriver(
      {
        listInvolvingViewer: vi.fn(async (input) => {
          pageCalls += 1
          if (pageCalls === 1) {
            return ok({ items: [row(1, REPOSITORY), row(2, REPOSITORY)], nextCursor: null })
          }
          if (input.limit === 20) return ok({ items: [row(1, REPOSITORY)], nextCursor: 'c2' })
          return ok({ items: [row(9, REPOSITORY)], nextCursor: null })
        }),
      },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend } = withSnapshot(pageBackend([driver], { ttlMs: 1 }).backend, {
      now: () => time,
    })

    await listChangeRequestsForWindow(REVIEW_QUERY, backend)
    time = 20_000
    await readReviewFigure(backend, true)
    time = 30_000
    await listChangeRequestsForWindow({ ...REVIEW_QUERY, limit: 5 }, backend)
    await listChangeRequestsForWindow(
      { ...REVIEW_QUERY, filters: { hosts: ['github.com'] } },
      backend,
    )

    const cached = await listChangeRequestsForWindow(REVIEW_QUERY, backend, { cached: true })
    expect(cached.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: {
        items: [expect.objectContaining({ number: 1 }), expect.objectContaining({ number: 2 })],
      },
    })
  })

  it('starts Source synced-head reads in parallel with a slower GitHub search', async () => {
    let releaseGithub = () => {}
    let sourceHeadsStartedBeforeGithubFinished = false
    const slowGithub = fakeDriver(
      {
        listInvolvingViewer: vi.fn(
          () =>
            new Promise<ChangeRequestOutcome<ChangeRequestPage>>((resolve) => {
              releaseGithub = () => resolve(ok({ items: [], nextCursor: null }))
            }),
        ),
      },
      { listStates: ['open'], hostWideList: true },
    )
    const source = sourceDriver(async (input) => {
      sourceHeadsStartedBeforeGithubFinished = true
      releaseGithub()
      return openList(input)
    })
    const { backend } = pageBackend([slowGithub, source], { hosts: HOSTS })

    const answer = await listChangeRequestsForWindow(MINE_QUERY, backend)

    expect(sourceHeadsStartedBeforeGithubFinished).toBe(true)
    expect(await headsOf(Promise.resolve(answer))).toEqual(['aaa111', 'bbb222', 'ccc333'])
  })
})
