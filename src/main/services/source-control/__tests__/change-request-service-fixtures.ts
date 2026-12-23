import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import {
  type ChangeRequestCapabilities,
  type ChangeRequestOutcome,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { vi } from 'vitest'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { createChangeRequestService } from '../change-request-service'

export const REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
}
export const REQUEST = { repository: REPOSITORY, number: 7 }
export const TTL_MS = 1_000

export function detail(overrides: Partial<ChangeRequestDetail> = {}) {
  const value: ChangeRequestDetail = {
    title: 'Fix',
    url: 'https://github.com/acme/app/pull/7',
    baseRef: 'main',
    headRef: 'fix',
    state: 'open',
    reference: '7',
    repository: REPOSITORY,
    number: 7,
    headCommit: 'abc',
    author: 'octocat',
    changedFiles: 1,
    additions: 1,
    deletions: 0,
    files: [],
    checks: [],
    checksState: 'none',
    reviewDecision: 'none',
    mergeability: 'mergeable',
    commentsCount: 0,
    reviewsCount: 0,
    reviewThreadsCount: 0,
    unresolvedReviewThreadsCount: 0,
    merge: { allowed: true, reason: null, methods: ['squash'] },
    updatedAt: null,
    body: null,
    ...overrides,
  }
  return value
}

export function ok<T>(value: T) {
  const outcome: ChangeRequestOutcome<T> = { ok: true, value }
  return outcome
}

/** A promise the test settles by hand, to hold a driver call in flight. */
export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

export function fakeDriver(
  overrides: Partial<ChangeRequestDriver> = {},
  capabilities: Partial<ChangeRequestCapabilities> = {},
) {
  const driver: ChangeRequestDriver = {
    id: 'github',
    capabilities: {
      ...NO_CHANGE_REQUEST_CAPABILITIES,
      listStates: ['open'],
      comment: true,
      actions: ['merge'],
      mergeMethods: ['squash'],
      ...capabilities,
    },
    viewer: vi.fn(async () => ok({ login: 'octocat' })),
    list: vi.fn(async () => ok({ items: [], nextCursor: null })),
    summary: vi.fn(async () => ok(detail())),
    detail: vi.fn(async () => ok(detail())),
    comment: vi.fn(async () => ok(null)),
    runAction: vi.fn(async () => ok(detail({ state: 'merged' }))),
    ...overrides,
  }
  return driver
}

export function serviceWith(drivers: readonly ChangeRequestDriver[]) {
  let now = 0
  const service = createChangeRequestService({ drivers, ttlMs: TTL_MS, now: () => now })
  return {
    service,
    advance: (ms: number) => {
      now += ms
    },
  }
}
