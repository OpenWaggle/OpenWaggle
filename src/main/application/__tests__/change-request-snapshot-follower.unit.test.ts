import type {
  LinkedChangeRequestIdentity,
  LinkedChangeRequestSnapshot,
} from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import { reportChangeRequestNotice } from '../../services/source-control/found-change-request-listener'
import {
  detail,
  ok,
  REPOSITORY,
} from '../../services/source-control/__tests__/change-request-service-fixtures'
import {
  createChangeRequestSnapshotFollower,
  SNAPSHOT_RECHECK_MS,
} from '../change-request-snapshot-follower'
import { installChangeRequestSnapshotFollower } from '../linked-change-request-refresh'

const URL = 'https://github.com/acme/app/pull/7'

/** A follower over a link table that links `linked` request URLs, writing at `clock.now`. */
function followerLinking(linked: readonly string[]) {
  const clock = { now: 1_000 }
  const writes: { identity: LinkedChangeRequestIdentity; snapshot: LinkedChangeRequestSnapshot }[] =
    []
  const follower = createChangeRequestSnapshotFollower({
    write: (identity, snapshot) =>
      Effect.sync(() => {
        writes.push({ identity, snapshot })
        return linked.includes(identity.url) ? ['session-1'] : []
      }),
    now: () => clock.now,
  })
  const follow = (notice: Parameters<typeof follower.follow>[0]) =>
    Effect.runPromise(follower.follow(notice))
  const followLink = (identity: LinkedChangeRequestIdentity) =>
    Effect.runPromise(follower.followLink(identity))
  return { follow, followLink, writes, clock }
}

describe('the linked change request snapshot follower', () => {
  it('writes what a detail read says to the links of that request', async () => {
    const { follow, writes } = followerLinking([URL])

    await follow({
      kind: 'read',
      read: {
        kind: 'detail',
        value: detail({
          url: URL,
          state: 'draft',
          reviewDecision: 'changes-requested',
          checks: [
            { name: 'lint', status: 'failed', url: null },
            { name: 'unit', status: 'passed', url: null },
          ],
          unresolvedReviewThreadsCount: 2,
          updatedAt: '2027-01-01T10:00:00Z',
        }),
      },
    })

    expect(writes).toHaveLength(1)
    expect(writes[0]?.identity).toMatchObject({ host: 'github.com', owner: 'acme', number: 7 })
    expect(writes[0]?.snapshot).toEqual({
      title: 'Fix',
      state: 'draft',
      headRef: 'fix',
      baseRef: 'main',
      checks: { passed: 1, failed: 1, pending: 0, failedNames: ['lint'] },
      reviewDecision: 'changes-requested',
      unresolvedCommentCount: 2,
      updatedAt: Date.parse('2027-01-01T10:00:00Z'),
      readAt: 1_000,
    })
  })

  // checksRollup counted a run that waits for approval as running, so the hover card and the
  // Summary said "1 check running".
  it('counts a pending check that waits on a person as waiting too', async () => {
    const { follow, writes } = followerLinking([URL])
    const waitingOn = { kind: 'workflow-approval' as const, author: 'mona' }

    await follow({
      kind: 'read',
      read: {
        kind: 'detail',
        value: detail({
          url: URL,
          checks: [
            { name: 'CI', status: 'pending', url: null, waitingOn },
            { name: 'unit', status: 'pending', url: null },
          ],
        }),
      },
    })

    expect(writes[0]?.snapshot.checks).toEqual({
      passed: 0,
      failed: 0,
      pending: 2,
      waiting: 1,
      failedNames: [],
    })
  })

  it('writes an unchanged read again only after the recheck interval', async () => {
    const { follow, writes, clock } = followerLinking([URL])
    const read = { kind: 'read' as const, read: { kind: 'summary' as const, value: detail() } }

    await follow(read)
    clock.now += 1_000
    await follow(read)
    expect(writes).toHaveLength(1)
    clock.now += SNAPSHOT_RECHECK_MS
    await follow(read)
    expect(writes).toHaveLength(2)
  })

  it('reads a changed request again only when its last write reached a link', async () => {
    const { follow } = followerLinking([URL])
    const readSummary = vi.fn(async () => ok(detail()))
    const change = { repository: REPOSITORY, number: 7, reason: 'write' as const }

    // Never read: nothing is known to link it, so nothing is asked.
    await follow({ kind: 'changed', change, readSummary })
    expect(readSummary).not.toHaveBeenCalled()

    await follow({ kind: 'read', read: { kind: 'summary', value: detail({ url: URL }) } })
    await follow({ kind: 'changed', change, readSummary })
    expect(readSummary).toHaveBeenCalledTimes(1)
  })

  it('costs one write that matches nothing, and no read, for a request nobody links', async () => {
    const { follow, writes } = followerLinking([])
    const readSummary = vi.fn(async () => ok(detail()))
    const other = 'https://github.com/acme/app/pull/8'

    await follow({
      kind: 'read',
      read: { kind: 'summary', value: detail({ url: other, number: 8 }) },
    })
    await follow({
      kind: 'changed',
      change: { repository: REPOSITORY, number: 8, reason: 'host-event' },
      readSummary,
    })

    expect(writes).toHaveLength(1)
    expect(readSummary).not.toHaveBeenCalled()
  })

  it('gives a link made after the request was read what that read said, at once', async () => {
    const { follow, followLink, writes } = followerLinking([])
    await follow({
      kind: 'read',
      read: { kind: 'summary', value: detail({ url: URL, state: 'draft' }) },
    })
    const [read] = writes
    if (!read) throw new Error('The read was not written.')

    // The composer links the request it just created; no later read would write an unchanged one.
    await followLink(read.identity)

    expect(writes).toHaveLength(2)
    expect(writes[1]?.snapshot).toEqual(read.snapshot)
  })

  it('writes nothing for a link to a request it never read', async () => {
    const { followLink, writes } = followerLinking([])

    await followLink({
      provider: 'github',
      host: 'github.com',
      owner: 'acme',
      repository: 'app',
      number: 99,
      url: 'https://github.com/acme/app/pull/99',
    })

    expect(writes).toHaveLength(0)
  })

  it('writes the counts of a checks read, placed by the request read before or after it', async () => {
    const { follow, writes } = followerLinking([URL])
    const checks = {
      headCommit: 'abc',
      state: 'pending' as const,
      checks: [
        { id: '1', name: 'unit', status: 'passed' as const, url: null },
        { id: '2', name: 'build', status: 'pending' as const, url: null },
      ],
    }
    const checksRead = {
      kind: 'checks' as const,
      request: { repository: REPOSITORY, number: 7 },
      value: checks,
    }

    // A checks read carries no URL: before any read of the request it waits for the next one.
    await follow({ kind: 'read', read: checksRead })
    expect(writes).toHaveLength(0)
    await follow({
      kind: 'read',
      read: { kind: 'summary', value: detail({ url: URL, checksState: 'pending' }) },
    })

    expect(writes.at(-1)?.snapshot.checks).toEqual({
      passed: 1,
      failed: 0,
      pending: 1,
      failedNames: [],
    })
  })

  // change-request-snapshot-follower.ts folded the request id for GitHub only.
  it('places checks on a TanStack Source request whatever the case of its names', async () => {
    const sourceUrl = 'https://source.example.test/@Acme/App/pull/7'
    const { follow, writes } = followerLinking([sourceUrl])
    const source = { provider: 'tanstack-source', host: 'source.example.test' } as const
    await follow({
      kind: 'read',
      read: {
        kind: 'summary',
        value: detail({
          url: sourceUrl,
          repository: { ...source, owner: 'Acme', repository: 'App' },
        }),
      },
    })
    await follow({
      kind: 'read',
      read: {
        kind: 'checks',
        request: { repository: { ...source, owner: 'acme', repository: 'app' }, number: 7 },
        value: {
          headCommit: 'abc',
          state: 'failing',
          checks: [{ id: '1', name: 'unit', status: 'failed', url: null }],
        },
      },
    })

    expect(writes).toHaveLength(2)
    expect(writes[1]?.snapshot.checks).toEqual({
      passed: 0,
      failed: 1,
      pending: 0,
      failedNames: ['unit'],
    })
  })

  it('never fails when the write fails', async () => {
    const follower = createChangeRequestSnapshotFollower({
      write: () => Effect.fail(new Error('database is locked')),
      now: () => 0,
    })

    await expect(
      Effect.runPromise(
        follower.follow({ kind: 'read', read: { kind: 'summary', value: detail() } }),
      ),
    ).resolves.toBeUndefined()
  })

  it('writes after the read that reported it has answered, never inside it', async () => {
    const updates: string[] = []
    const links = Layer.succeed(
      LinkedChangeRequestRepository,
      LinkedChangeRequestRepository.of({
        upsert: () => Effect.succeed({ status: 'limit-reached' }),
        dismiss: () => Effect.succeed(false),
        listForSession: () => Effect.succeed([]),
        listForSessions: () => Effect.succeed([]),
        updateSnapshot: (input) =>
          Effect.sync(() => {
            updates.push(input.key)
            return []
          }),
        sessionsInWorktree: () => Effect.succeed([]),
      }),
    )

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* installChangeRequestSnapshotFollower
          reportChangeRequestNotice({ kind: 'read', read: { kind: 'detail', value: detail() } })
          // The read's caller continues before the snapshot is written.
          expect(updates).toEqual([])
          yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)))
        }),
      ).pipe(Effect.provide(links)),
    )

    expect(updates).toHaveLength(1)
  })
})
