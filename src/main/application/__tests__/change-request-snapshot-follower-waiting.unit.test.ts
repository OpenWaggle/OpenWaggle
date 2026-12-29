import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { describe, expect, it } from 'vitest'
import {
  detail,
  REPOSITORY,
} from '../../services/source-control/__tests__/change-request-service-fixtures'
import { SNAPSHOT_RECHECK_MS } from '../change-request-snapshot-follower'
import { followerLinking, URL } from './change-request-snapshot-follower.test-support'

/* A run that waits for approval (#702): a detail sees it, a summary or a list row does not. */

const WAITING_ON = { kind: 'workflow-approval' as const, author: 'mona' }
const WAITING_CHECKS: ChangeRequestCheck[] = [
  { id: 'c1', name: 'CI', status: 'pending' as const, url: null, waitingOn: WAITING_ON },
  { id: 'c2', name: 'lint', status: 'passed' as const, url: null },
]
const WAITING = { passed: 1, failed: 0, pending: 1, waiting: 1, failedNames: [] }
const HEAD = detail().headCommit
/** Less than the recheck interval, so the detail's counts are still fresh. */
const SOON = 60_000

function waitingDetail(
  checks: NonNullable<Parameters<typeof detail>[0]>['checks'] = WAITING_CHECKS,
) {
  return {
    kind: 'read' as const,
    read: { kind: 'detail' as const, value: detail({ url: URL, checks }) },
  }
}

/** A summary; its title differs from the detail's, so the follower writes it at once. */
function summary(overrides: NonNullable<Parameters<typeof detail>[0]>) {
  return {
    kind: 'read' as const,
    read: { kind: 'summary' as const, value: detail({ url: URL, title: 'Summary', ...overrides }) },
  }
}

describe('the snapshot follower and checks that wait on a person', () => {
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

  // summaryChecks dropped the counts: a passing summary disagreed with pending 1, and a summary
  // with no checks wrote zeros, so the card flipped between waiting and no checks on each read.
  it.each(['passing', 'none'] as const)(
    'keeps the waiting counts of a fresh detail through a summary of its head that says %s',
    async (checksState) => {
      const { follow, writes, clock } = followerLinking([URL])

      await follow(waitingDetail())
      clock.now += SOON
      await follow(summary({ checksState }))

      expect(writes.map((write) => write.snapshot.checks)).toEqual([WAITING, WAITING])
    },
  )

  // waitsUnseen kept the wait through every passing summary, so a run someone approved on GitHub,
  // whose jobs then passed, still read as waiting until a detail read came.
  it.each(['passing', 'none'] as const)(
    'calls the counts unknown once the detail is stale and a summary says %s',
    async (checksState) => {
      const { follow, writes, clock } = followerLinking([URL])

      await follow(waitingDetail())
      clock.now += SNAPSHOT_RECHECK_MS
      await follow(summary({ checksState }))

      expect(writes.at(-1)?.snapshot.checks).toBeNull()
    },
  )

  // waitsUnseen kept the old head's wait through the summary of a new head.
  it.each([
    ['passing', null],
    ['none', { passed: 0, failed: 0, pending: 0, failedNames: [] }],
  ] as const)(
    'reads the summary of a new head by its own rule when it says %s',
    async (checksState, expected) => {
      const { follow, writes, clock } = followerLinking([URL])

      await follow(waitingDetail())
      clock.now += SOON
      await follow(summary({ checksState, headCommit: 'f'.repeat(40) }))

      expect(writes.at(-1)?.snapshot.checks).toEqual(expected)
    },
  )

  it('keeps nothing through a passing summary when the counts hold a failure', async () => {
    const { follow, writes, clock } = followerLinking([URL])

    await follow(
      waitingDetail([
        { name: 'CI', status: 'pending', url: null, waitingOn: WAITING_ON },
        { name: 'lint', status: 'failed', url: null },
      ]),
    )
    clock.now += SOON
    await follow(summary({ checksState: 'passing' }))

    expect(writes.at(-1)?.snapshot.checks).toBeNull()
  })

  it('takes a checks read of the head as the source of a later summary', async () => {
    const { follow, writes, clock } = followerLinking([URL])

    await follow(summary({ checksState: 'passing' }))
    clock.now += SNAPSHOT_RECHECK_MS
    await follow({
      kind: 'read',
      read: {
        kind: 'checks',
        request: { repository: REPOSITORY, number: 7 },
        value: { headCommit: HEAD, state: 'pending', checks: WAITING_CHECKS },
      },
    })
    clock.now += SOON
    await follow(summary({ checksState: 'passing', title: 'Renamed' }))

    expect(writes.at(-1)?.snapshot.checks).toEqual(WAITING)
  })
})
