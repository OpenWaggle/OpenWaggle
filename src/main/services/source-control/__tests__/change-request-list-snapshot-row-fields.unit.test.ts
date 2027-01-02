import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CHANGE_REQUEST_LIST_CACHE_FILE,
  createChangeRequestListSnapshotStore,
} from '../change-request-list-snapshot-store'
import type { ChangeRequestPageBackend } from '../change-request-page-backend'
import { listChangeRequestsForWindow } from '../change-request-page-list'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'

/*
 * The cached list keeps a row's checks counts and comment count (issue #702, prototype C2), and a
 * cache file written before the fields existed still decodes.
 */

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const MINE_QUERY: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {} }

function withSnapshot(backend: ChangeRequestPageBackend, dir: string, now: number) {
  const listSnapshot = createChangeRequestListSnapshotStore({
    directory: () => dir,
    credentialEpoch: () => 0,
    now: () => now,
  })
  return { backend: { ...backend, listSnapshot }, listSnapshot }
}

describe('Pull requests list snapshot row fields', () => {
  it('round-trips a row’s checks counts and comment count, and reads a cache written without them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-pr-cache-'))
    tempDirs.push(dir)
    const counted = row(12, REPOSITORY, {
      checksState: 'pending',
      checksCounts: { passed: 6, failed: 1, pending: 2, total: 10 },
      commentCount: 4,
    })
    const bare = row(13, REPOSITORY)
    const driver = fakeDriver(
      { listInvolvingViewer: vi.fn(async () => ok({ items: [counted, bare], nextCursor: null })) },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend: base } = pageBackend([driver], { ttlMs: 10_000 })
    const { backend, listSnapshot } = withSnapshot(base, dir, 10_000)
    await listChangeRequestsForWindow(MINE_QUERY, backend)
    await listSnapshot.flush()

    const relaunchedDriver = fakeDriver(
      { listInvolvingViewer: vi.fn() },
      { listStates: ['open'], hostWideList: true },
    )
    const { backend: relaunchedBase } = pageBackend([relaunchedDriver], { ttlMs: 10_000 })
    const { backend: relaunched } = withSnapshot(relaunchedBase, dir, 20_000)
    const cached = await listChangeRequestsForWindow(MINE_QUERY, relaunched, { cached: true })
    const items = cached.hosts[0]?.outcome.ok ? cached.hosts[0].outcome.value.items : []
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      number: 12,
      checksCounts: { passed: 6, failed: 1, pending: 2, total: 10 },
      commentCount: 4,
    })
    // A row the host gave neither for stays without them: the keys are not written as undefined.
    expect(items[1] === undefined ? null : 'checksCounts' in items[1]).toBe(false)
    expect(items[1] === undefined ? null : 'commentCount' in items[1]).toBe(false)

    // A cache file written before the fields existed decodes: its rows lack the keys.
    const file = path.join(dir, CHANGE_REQUEST_LIST_CACHE_FILE)
    const older: unknown = JSON.parse(
      fs
        .readFileSync(file, 'utf8')
        .replaceAll(/"(?:checksCounts|commentCount)":(?:\{[^}]*\}|\d+),?/gu, ''),
    )
    fs.writeFileSync(file, JSON.stringify(older))
    const { backend: afterUpdate } = withSnapshot(relaunchedBase, dir, 30_000)
    const legacy = await listChangeRequestsForWindow(MINE_QUERY, afterUpdate, { cached: true })
    const legacyRow = legacy.hosts[0]?.outcome.ok
      ? legacy.hosts[0].outcome.value.items[0]
      : undefined
    expect(legacyRow).toMatchObject({ number: 12, checksState: 'pending' })
    expect(legacyRow === undefined ? null : 'checksCounts' in legacyRow).toBe(false)
  })
})
