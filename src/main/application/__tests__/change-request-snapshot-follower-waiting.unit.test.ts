import { describe, expect, it } from 'vitest'
import { detail } from '../../services/source-control/__tests__/change-request-service-fixtures'
import { SNAPSHOT_RECHECK_MS } from '../change-request-snapshot-follower'
import { followerLinking, URL } from './change-request-snapshot-follower.test-support'

/* A run that waits for approval (#702): a detail sees it, a summary or a list row does not. */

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
    'keeps the waiting counts of a detail through a summary that says %s',
    async (checksState) => {
      const { follow, writes, clock } = followerLinking([URL])
      const waitingOn = { kind: 'workflow-approval' as const, author: 'mona' }
      const waitingDetail = {
        kind: 'read' as const,
        read: {
          kind: 'detail' as const,
          value: detail({
            url: URL,
            checks: [
              { name: 'CI', status: 'pending', url: null, waitingOn },
              { name: 'lint', status: 'passed', url: null },
            ],
          }),
        },
      }
      const counts = { passed: 1, failed: 0, pending: 1, waiting: 1, failedNames: [] }

      await follow(waitingDetail)
      clock.now += SNAPSHOT_RECHECK_MS
      await follow({
        kind: 'read',
        read: { kind: 'summary', value: detail({ url: URL, checksState }) },
      })
      clock.now += SNAPSHOT_RECHECK_MS
      await follow(waitingDetail)

      expect(writes.map((write) => write.snapshot.checks)).toEqual(writes.map(() => counts))
      expect(writes.length).toBeGreaterThanOrEqual(1)
    },
  )
})
