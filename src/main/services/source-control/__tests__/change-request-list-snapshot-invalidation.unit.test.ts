import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  ChangeRequestHostList,
  ChangeRequestListQuery,
} from '@shared/types/change-request-page'
import type { Settings } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as platformFileAccess from '../../../adapters/platform-file-access'
import { sessionHostStateRoot } from '../../../boot/session-host-layout'
import { appPaths } from '../../../host-shell/app-paths'
import { SessionRepository } from '../../../ports/session-repository'
import {
  bumpChangeRequestCredentialEpoch,
  CHANGE_REQUEST_LIST_CACHE_FILE,
  changeRequestCredentialEpoch,
  changeRequestListCacheDirectory,
  installChangeRequestPageSources,
} from '../../../session-host/change-request-page-sources'
import { SettingsService } from '../../settings-service'
import { createChangeRequestListSnapshotStore } from '../change-request-list-snapshot-store'
import { listChangeRequestsForWindow } from '../change-request-page-list'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'

/*
 * Snapshot cache security and persistence invariants (#702 review):
 * - credential epoch bump before lazy-module load removes the on-disk cache and skips reload
 * - concurrent credential epoch bump while reading from disk discards the stale disk entries
 * - byte-capped LRU eviction uses UTF-8 byte length so disk persistence never freezes
 */

vi.mock('../change-request-service-runtime', () => ({
  changeRequestService: () => ({ onAnyChange: () => () => undefined }),
}))

const tempDirs: string[] = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-pr-cache-inv-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const MINE_QUERY: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {} }
const REVIEW_QUERY: ChangeRequestListQuery = {
  view: 'review-requested',
  state: 'open',
  filters: {},
}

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

describe('Pull requests snapshot credential invalidation and byte eviction', () => {
  it('deletes the on-disk snapshot on credential bump before the store instantiates and ignores pre-bump disk entries', async () => {
    const userData = makeTempDir()
    const stateDir = sessionHostStateRoot(userData)
    fs.mkdirSync(stateDir, { recursive: true })
    vi.spyOn(appPaths, 'userData').mockReturnValue(userData)

    // Persist an earlier account's snapshot on disk.
    const writer = createChangeRequestListSnapshotStore({
      directory: () => stateDir,
      credentialEpoch: () => 0,
      now: () => 10_000,
    })
    writer.rememberHostList('mine', 'open', hostPart(1, 'Old account PR'))
    await writer.flush()
    const cacheFile = path.join(stateDir, CHANGE_REQUEST_LIST_CACHE_FILE)
    expect(fs.existsSync(cacheFile)).toBe(true)

    // Simulate a Host process that installed page sources and bumped credentials before loading the store.
    const layer = Layer.mergeAll(
      Layer.succeed(SessionRepository, {
        ...fromPartial<SessionRepository['Service']>({}),
        listProjectPage: () => Effect.succeed({ paths: [] }),
      }),
      Layer.succeed(SettingsService, {
        ...fromPartial<SettingsService['Service']>({}),
        get: () => Effect.succeed(fromPartial<Settings>({ projectPath: null, recentProjects: [] })),
      }),
    )
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* installChangeRequestPageSources
          expect(changeRequestListCacheDirectory()).toBe(stateDir)
          bumpChangeRequestCredentialEpoch()
          yield* Effect.promise(() =>
            vi.waitFor(() => {
              expect(fs.existsSync(cacheFile)).toBe(false)
            }),
          )
        }),
      ).pipe(Effect.provide(layer)),
    )

    // Even if disk still held a pre-bump file, a fresh store created at epoch > 0 never loads it.
    fs.writeFileSync(
      cacheFile,
      JSON.stringify({
        version: 1,
        entries: [
          { key: 'github:github.com|mine|open', savedAt: 10_000, part: hostPart(1, 'Leaked') },
        ],
      }),
    )
    const afterBump = createChangeRequestListSnapshotStore({
      directory: () => stateDir,
      credentialEpoch: changeRequestCredentialEpoch,
      now: () => 11_000,
    })
    const { backend } = pageBackend([fakeDriver({}, { listStates: ['open'], hostWideList: true })])
    const cached = await listChangeRequestsForWindow(
      MINE_QUERY,
      { ...backend, listSnapshot: afterBump },
      { cached: true },
    )
    expect(cached).toEqual({ hosts: [] })
  })

  it('discards disk entries if the credential epoch bumps while ensureLoaded is reading disk', async () => {
    const dir = makeTempDir()
    const seed = createChangeRequestListSnapshotStore({
      directory: () => dir,
      credentialEpoch: () => 0,
      now: () => 10_000,
    })
    seed.rememberHostList('mine', 'open', hostPart(7, 'Account A PR'))
    await seed.flush()
    const rawDiskText = fs.readFileSync(path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE), 'utf8')

    let resolveRead: (value: string | undefined) => void = () => {}
    const readPending = new Promise<string | undefined>((resolve) => {
      resolveRead = resolve
    })
    vi.spyOn(platformFileAccess, 'fileTextIfPresent').mockReturnValue(
      Effect.promise(() => readPending),
    )

    let epoch = 0
    const reader = createChangeRequestListSnapshotStore({
      directory: () => dir,
      credentialEpoch: () => epoch,
      now: () => 12_000,
    })
    const { backend } = pageBackend([fakeDriver({}, { listStates: ['open'], hostWideList: true })])

    const readPromise = listChangeRequestsForWindow(
      MINE_QUERY,
      { ...backend, listSnapshot: reader },
      { cached: true },
    )
    // Credential changes mid-read before disk finishes answering.
    epoch = 1
    resolveRead(rawDiskText)

    expect(await readPromise).toEqual({ hosts: [] })
  })

  it('evicts oldest entries by UTF-8 byte length so disk persistence never freezes', async () => {
    const dir = makeTempDir()
    let time = 10_000
    // Measure one multi-byte UTF-8 entry so maxBytes fits 1 entry but not 2.
    const emojiTitle = '🚀'.repeat(40)
    const probe = createChangeRequestListSnapshotStore({
      directory: () => dir,
      now: () => time,
    })
    probe.rememberHostList('mine', 'open', hostPart(1, emojiTitle))
    await probe.flush()
    const singleEntryBytes = Buffer.byteLength(
      fs.readFileSync(path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE), 'utf8'),
      'utf8',
    )
    fs.rmSync(path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE), { force: true })

    // Cap allows 1 entry (in UTF-8 bytes) plus small overhead, but not 2 entries.
    const capped = createChangeRequestListSnapshotStore({
      directory: () => dir,
      now: () => time,
      maxBytes: singleEntryBytes + 32,
    })
    capped.rememberHostList('mine', 'open', hostPart(1, emojiTitle))
    time = 20_000
    capped.rememberHostList('review-requested', 'open', hostPart(2, emojiTitle))
    await capped.flush()

    // Oldest entry (`mine`) was evicted so the newest (`review-requested`) still persisted to disk.
    const reloaded = createChangeRequestListSnapshotStore({
      directory: () => dir,
      now: () => 25_000,
    })
    const { backend } = pageBackend([
      fakeDriver({ listInvolvingViewer: vi.fn(async () => ok({ items: [], nextCursor: null })) }),
    ])
    const mineCached = await listChangeRequestsForWindow(
      MINE_QUERY,
      { ...backend, listSnapshot: reloaded },
      { cached: true },
    )
    const reviewCached = await listChangeRequestsForWindow(
      REVIEW_QUERY,
      { ...backend, listSnapshot: reloaded },
      { cached: true },
    )
    expect(mineCached).toEqual({ hosts: [] })
    expect(reviewCached.hosts[0]?.outcome).toMatchObject({
      ok: true,
      value: { items: [expect.objectContaining({ number: 2 })] },
    })
  })
})
