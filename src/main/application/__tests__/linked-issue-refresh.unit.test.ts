import { SessionId } from '@shared/types/brand'
import { type IssueDetail, NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'
import type { LinkedIssueIdentity } from '@shared/types/linked-issue'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IssueTrackerDriver } from '../../ports/issue-tracker-driver'
import {
  LinkedIssueRepository,
  type LinkedIssueRepositoryShape,
} from '../../ports/linked-issue-repository'
import { reportIssueNotice } from '../../services/source-control/found-issue-listener'
import { configureIssueTrackerDrivers } from '../../services/source-control/issue-tracker-service-runtime'
import { createLinkedIssueRefresher, installLinkedIssueRefresh } from '../linked-issue-refresh'

const TARGET_REPO = {
  tracker: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
} as const

const IDENTITY: LinkedIssueIdentity = {
  tracker: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
  number: 42,
  url: 'https://github.com/acme/widgets/issues/42',
}

const SAMPLE_DETAIL: IssueDetail = {
  tracker: 'github',
  host: 'github.com',
  repository: 'acme/widgets',
  number: 42,
  url: IDENTITY.url,
  title: 'Updated title',
  state: 'open',
  stateReason: null,
  author: { login: 'mona', name: 'Mona', avatarUrl: null },
  assignees: [],
  labels: [{ name: 'bug', color: 'ff0000', description: null }],
  commentCount: 3,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-02T00:00:00Z',
  closedAt: null,
  body: 'Body',
  reactions: [],
  locked: false,
}

async function flushTimers() {
  for (let i = 0; i < 6; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

afterEach(() => {
  configureIssueTrackerDrivers(null)
})

describe('linked-issue refresh', () => {
  it('enforces REFRESH_SPACING_MS by default and bypasses it when force is true', async () => {
    let now = 1_000
    const read = vi.fn(async () => ({ ok: true as const, value: SAMPLE_DETAIL }))
    const refresher = createLinkedIssueRefresher({ read, now: () => now })

    expect(refresher.request(IDENTITY)).toBe(true)
    await flushTimers()
    expect(read).toHaveBeenCalledTimes(1)

    now += 1_000
    expect(refresher.request(IDENTITY)).toBe(false)
    expect(read).toHaveBeenCalledTimes(1)

    expect(refresher.request(IDENTITY, true)).toBe(true)
    await flushTimers()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('refreshes linked issues on write-only notices, skips unlinked ones, and deduplicates read+write', async () => {
    const detail = vi.fn(async () => ({ ok: true as const, value: SAMPLE_DETAIL }))
    const driver: IssueTrackerDriver = {
      id: 'github',
      capabilities: { ...NO_ISSUE_CAPABILITIES, comments: true },
      list: vi.fn(async () => ({ ok: true as const, value: { items: [], nextCursor: null } })),
      detail,
    }
    configureIssueTrackerDrivers([driver], { ttlMs: 0 })

    const linkedKeys = new Set(['issue:github.com/acme/widgets#42'])
    const repo = fromPartial<LinkedIssueRepositoryShape>({
      updateSnapshot: vi.fn(() => Effect.succeed([])),
      sessionsLinking: vi.fn((keys: readonly string[]) => {
        const byKey: Record<
          string,
          readonly {
            readonly sessionId: SessionId
            readonly title: string
            readonly projectPath: string | null
            readonly archived: boolean
          }[]
        > = {}
        for (const key of keys) {
          byKey[key] = linkedKeys.has(key)
            ? [
                {
                  sessionId: SessionId('session-1'),
                  title: 'S1',
                  projectPath: '/repo',
                  archived: false,
                },
              ]
            : []
        }
        return Effect.succeed(byKey)
      }),
    })

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* installLinkedIssueRefresh

          // 1. Write-only notice for an unlinked issue is skipped.
          reportIssueNotice({
            kind: 'changed',
            change: { target: TARGET_REPO, number: 99, reason: 'write' },
          })
          yield* Effect.promise(flushTimers)
          expect(repo.sessionsLinking).toHaveBeenCalledWith(['issue:github.com/acme/widgets#99'])
          expect(detail).toHaveBeenCalledTimes(0)

          // 2. Write-only notice for a linked issue triggers a detail refresh.
          reportIssueNotice({
            kind: 'changed',
            change: { target: TARGET_REPO, number: 42, reason: 'write' },
          })
          yield* Effect.promise(() =>
            vi.waitFor(() => {
              expect(detail).toHaveBeenCalledTimes(1)
            }),
          )
          // Drain the refresher's `.finally()` so `pending.has(key)` is clear before step 3.
          yield* Effect.promise(flushTimers)
          expect(repo.sessionsLinking).toHaveBeenCalledTimes(2)

          // 3. A read notice followed immediately by a write notice is deduplicated.
          reportIssueNotice({
            kind: 'read',
            read: { kind: 'detail', value: SAMPLE_DETAIL },
          })
          reportIssueNotice({
            kind: 'changed',
            change: { target: TARGET_REPO, number: 42, url: SAMPLE_DETAIL.url, reason: 'write' },
          })
          yield* Effect.promise(flushTimers)
          expect(repo.sessionsLinking).toHaveBeenCalledTimes(2)
          expect(detail).toHaveBeenCalledTimes(1)
        }),
      ).pipe(Effect.provide(Layer.succeed(LinkedIssueRepository, repo))),
    )
  })
})
