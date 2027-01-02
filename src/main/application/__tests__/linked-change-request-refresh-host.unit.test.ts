import { SessionId } from '@shared/types/brand'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import type { LinkedChangeRequestSource } from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import type { LinkedIssueRepository } from '../../ports/linked-issue-repository'
import type { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import {
  detail,
  fakeDriver,
  ok,
} from '../../services/source-control/__tests__/change-request-service-fixtures'
import {
  changeRequestService,
  configureChangeRequestDrivers,
} from '../../services/source-control/change-request-service-runtime'
import { subscribeSessionHostEvents } from '../../session-host/session-host-events'
import { dispatchHostUiLinkedChangeRequestOperation } from '../host-ui-linked-change-request-dispatcher'
import {
  installChangeRequestSnapshotFollower,
  installLinkedChangeRequestRefresh,
} from '../linked-change-request-refresh'
import { linkChangeRequest, listSessionLinkedChangeRequests } from '../linked-change-requests'
import { changedSessions, runLinks, useLinkDatabase } from './linked-change-requests.test-support'

const SESSION = SessionId('other')
const CHECKS: readonly ChangeRequestCheck[] = [
  { id: '1', name: 'unit', status: 'passed', url: null },
  { id: '2', name: 'e2e', status: 'passed', url: null },
  { id: '3', name: 'build', status: 'pending', url: null },
  { id: '4', name: 'lint', status: 'failed', url: null },
]

const urlOf = (number: number) => `https://github.com/acme/app/pull/${number}`

/** A GitHub driver whose detail of request n is titled `Request n`, with `CHECKS`. */
function driverOfRequests(overrides: Partial<ChangeRequestDriver> = {}) {
  return fakeDriver(
    {
      detail: vi.fn(async (target: ChangeRequestTarget) =>
        ok(
          detail({
            url: urlOf(target.number),
            number: target.number,
            title: `Request ${target.number}`,
            checks: CHECKS.map(({ name, status, url }) => ({ name, status, url })),
          }),
        ),
      ),
      ...overrides,
    },
    { checks: true },
  )
}

/** Lets the follower's and the refresher's queued work run out. */
async function settle() {
  for (let round = 0; round < 10; round += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/**
 * Runs `body` while the Host's follower, and the refresher unless left out, are installed; `settle`
 * waits for the refresher's reads and the writes they lead to.
 */
function withHostFollowing(body: (settle: () => Promise<void>) => Promise<void>, refresh = true) {
  return runLinks(
    Effect.scoped(
      Effect.gen(function* () {
        yield* installChangeRequestSnapshotFollower
        const refresher = refresh ? yield* installLinkedChangeRequestRefresh : null
        const settleAll = async () => {
          await settle()
          await refresher?.settled()
          await settle()
        }
        yield* Effect.promise(() => body(settleAll))
      }),
    ),
  )
}

async function snapshots() {
  const links = await runLinks(listSessionLinkedChangeRequests(SESSION))
  return links.map((link) => link.snapshot)
}

function listOnce() {
  const list: Effect.Effect<
    unknown,
    unknown,
    LinkedChangeRequestRepository | LinkedIssueRepository | ChangeRequestWatchRepository
  > = dispatchHostUiLinkedChangeRequestOperation('linked-change-requests:list', [SESSION])
  return runLinks(list)
}

describe('linked change requests read without a watch', () => {
  useLinkDatabase()
  afterEach(() => configureChangeRequestDrivers(null))

  it('reads a request once when the person, the agent or a shell command links it', async () => {
    const driver = driverOfRequests()
    configureChangeRequestDrivers([driver])
    const sources: readonly LinkedChangeRequestSource[] = ['person', 'agent-tool', 'shell-command']

    await withHostFollowing(async (settled) => {
      for (const [index, source] of sources.entries()) {
        await runLinks(linkChangeRequest(SESSION, { url: urlOf(index + 1) }, source))
      }
      await settled()
    })

    expect(driver.detail).toHaveBeenCalledTimes(3)
    expect((await snapshots()).map((snapshot) => [snapshot?.title, snapshot?.checks])).toEqual(
      [1, 2, 3].map((number) => [
        `Request ${number}`,
        { passed: 2, failed: 1, pending: 1, failedNames: ['lint'] },
      ]),
    )
  })

  it('keeps a link whose read failed, unread, and links it all the same', async () => {
    const driver = driverOfRequests({
      detail: vi.fn(async () => ({
        ok: false as const,
        code: 'unknown' as const,
        message: 'Down.',
      })),
    })
    configureChangeRequestDrivers([driver])

    await withHostFollowing(async (settled) => {
      const linked = await runLinks(linkChangeRequest(SESSION, { url: urlOf(1) }, 'person'))
      expect(linked).toMatchObject({ status: 'linked' })
      await settled()
    })

    expect(driver.detail).toHaveBeenCalledOnce()
    expect(await snapshots()).toEqual([null])
  })

  it('does not loop: a list reads an unread link, its event lists again, which reads nothing', async () => {
    const driver = driverOfRequests()
    // No cache: a second read here would reach the driver, so the count shows it.
    configureChangeRequestDrivers([driver], { ttlMs: 0 })
    // Linked before the Host followed links, so it was never read: the window's list must read it.
    await runLinks(linkChangeRequest(SESSION, { url: urlOf(1) }, 'person'))
    let lists = 0
    // The window's query: every event for the Session invalidates the list, which reads it again.
    const stop = subscribeSessionHostEvents((event) => {
      if (event.kind === 'session-change-requests-changed' && event.sessionId === SESSION) {
        lists += 1
        void listOnce()
      }
    })
    const eventsBefore = changedSessions().length

    try {
      await withHostFollowing(async (settled) => {
        lists += 1
        await listOnce()
        await settled()
        await settled()
      })
    } finally {
      stop()
    }

    expect(driver.detail).toHaveBeenCalledOnce()
    expect(changedSessions().length - eventsBefore).toBe(1)
    expect(lists).toBe(2)
    expect((await snapshots())[0]?.title).toBe('Request 1')
  })

  it("writes the check counts a watch's summary and checks reads find", async () => {
    const driver = driverOfRequests({
      summary: vi.fn(async () => ok(detail({ url: urlOf(7), checksState: 'failing' }))),
      checks: vi.fn(async () =>
        ok({ headCommit: 'abc', state: 'failing' as const, checks: CHECKS }),
      ),
    })
    configureChangeRequestDrivers([driver], { ttlMs: 0 })
    await runLinks(linkChangeRequest(SESSION, { url: urlOf(7) }, 'person'))

    // Only the follower: what the watch's poller reads every two minutes, and nothing else.
    await withHostFollowing(async () => {
      const service = changeRequestService()
      const target = { repository: detail().repository, number: 7, background: true }
      await service.summary(target)
      await settle()
      expect((await snapshots())[0]?.checks).toBeNull()
      await service.checks(target)
      await settle()
      expect((await snapshots())[0]?.checks).toEqual({
        passed: 2,
        failed: 1,
        pending: 1,
        failedNames: ['lint'],
      })
      // The next poll's summary agrees with the counts, so it keeps them.
      await service.summary(target)
      await settle()
    }, false)

    expect((await snapshots())[0]?.checks?.failedNames).toEqual(['lint'])
    expect(driver.detail).not.toHaveBeenCalled()
  })
})
