import { SessionId } from '@shared/types/brand'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestSnapshot,
} from '@shared/types/linked-change-request'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { describe, expect, it } from 'vitest'
import {
  deferred,
  ok,
} from '../../services/source-control/__tests__/change-request-service-fixtures'
import {
  createLinkedChangeRequestRefresher,
  LINK_REFRESH_HOST_REST_MS,
  LINK_REFRESH_SPACING_MS,
  LINK_REFRESH_STALE_MS,
  linkNeedsRead,
  MAX_UNREAD_REFRESHES_PER_SUMMARIES,
} from '../linked-change-request-refresh'

const NOW = 10 * LINK_REFRESH_STALE_MS

function link(
  number: number,
  snapshot: Partial<LinkedChangeRequestSnapshot> | null = null,
  url = `https://github.com/o/r/pull/${number}`,
) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  if (!identity) throw new Error('Not a request URL.')
  const value: LinkedChangeRequest = {
    sessionId: SessionId('session-1'),
    key: linkedChangeRequestKey(identity),
    identity,
    source: 'person',
    linkedAt: 1,
    snapshot:
      snapshot === null
        ? null
        : {
            title: 'Fix',
            state: 'open',
            headRef: null,
            baseRef: null,
            checks: null,
            reviewDecision: null,
            unresolvedCommentCount: null,
            updatedAt: null,
            readAt: NOW,
            ...snapshot,
          },
    watch: null,
  }
  return value
}

/** A refresher whose reads wait until the test answers them. */
function refresherWithHeldReads(readsWithoutCheckout?: (provider: string) => boolean | null) {
  const clock = { now: NOW }
  const reads: {
    target: ChangeRequestTarget
    answer: (outcome: ChangeRequestOutcome<unknown>) => void
  }[] = []
  const refresher = createLinkedChangeRequestRefresher({
    read: (target) => {
      const held = deferred<ChangeRequestOutcome<unknown>>()
      reads.push({ target, answer: held.resolve })
      return held.promise
    },
    now: () => clock.now,
    ...(readsWithoutCheckout === undefined ? {} : { readsWithoutCheckout }),
  })
  const numbers = () => reads.map((read) => read.target.number)
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { refresher, reads, numbers, clock, flush }
}

describe('which links a window list reads again', () => {
  it('reads one never read, and a live one read more than five minutes ago', () => {
    expect(linkNeedsRead(link(1), NOW)).toBe(true)
    expect(linkNeedsRead(link(1, { readAt: NOW - 1000 }), NOW)).toBe(false)
    expect(linkNeedsRead(link(1, { readAt: NOW - LINK_REFRESH_STALE_MS }), NOW)).toBe(true)
    expect(linkNeedsRead(link(1, { state: 'draft', readAt: 0 }), NOW)).toBe(true)
  })

  it('reads a merged or closed request once, never again', () => {
    expect(linkNeedsRead(link(1, { state: 'merged', readAt: 0 }), NOW)).toBe(false)
    expect(linkNeedsRead(link(1, { state: 'closed', readAt: 0 }), NOW)).toBe(false)
  })
})

describe('the linked change request refresher', () => {
  it('keeps one read in flight per request and two reads at once', async () => {
    const { refresher, reads, numbers, flush } = refresherWithHeldReads()

    refresher.refreshListed([link(1), link(2), link(3)])
    refresher.refreshListed([link(1), link(2), link(3)])
    await flush()
    expect(numbers()).toEqual([1, 2])

    reads[0]?.answer(ok(null))
    await flush()
    expect(numbers()).toEqual([1, 2, 3])
    // The second list's request 3 waited behind the first one's, so it is not read twice.
    reads[1]?.answer(ok(null))
    await flush()
    expect(numbers()).toEqual([1, 2, 3])
  })

  it('does not read a request again within a minute of its last read', async () => {
    const { refresher, reads, numbers, clock, flush } = refresherWithHeldReads()
    refresher.refreshListed([link(1)])
    await flush()
    reads[0]?.answer({ ok: false, code: 'not-found', message: 'Gone.' })
    await refresher.settled()

    refresher.refreshListed([link(1)])
    await flush()
    expect(numbers()).toEqual([1])
    clock.now += LINK_REFRESH_SPACING_MS
    refresher.refreshListed([link(1)])
    await flush()

    expect(numbers()).toEqual([1, 1])
  })

  it('never queues a request whose driver reads only in a checkout', async () => {
    const { refresher, numbers, flush } = refresherWithHeldReads(
      (provider) => provider !== 'gitlab',
    )

    refresher.refreshListed([link(7, null, 'https://gitlab.com/o/r/-/merge_requests/7'), link(8)])
    refresher.request(link(9, null, 'https://gitlab.com/o/r/-/merge_requests/9').identity)
    await flush()

    expect(numbers()).toEqual([8])
  })

  it('leaves a host alone once it answered there is no credential for it', async () => {
    const { refresher, reads, numbers, clock, flush } = refresherWithHeldReads()
    refresher.refreshListed([link(1)])
    await flush()
    reads[0]?.answer({ ok: false, code: 'not-authenticated', message: 'Sign in.' })
    await refresher.settled()

    refresher.refreshListed([link(2)])
    await flush()
    expect(numbers()).toEqual([1])
    clock.now += LINK_REFRESH_HOST_REST_MS
    refresher.refreshListed([link(2)])
    await flush()
    expect(numbers()).toEqual([1, 2])
  })

  it('reads nothing for a plain link or a host whose provider is undecided', async () => {
    const { refresher, numbers, flush } = refresherWithHeldReads()
    const plain = linkedChangeRequestIdentityFromUrl('https://example.test/review/4')
    const undecided = linkedChangeRequestIdentityFromUrl(
      'https://git.example.test/o/r/pull/5',
      () => false,
    )
    if (!plain || !undecided) throw new Error('Not a URL.')

    expect(refresher.request(plain)).toBe(false)
    expect(refresher.request(undecided)).toBe(false)
    await flush()
    expect(numbers()).toEqual([])
  })

  it('reads only a few never-read links for the sidebar, and no stale ones', async () => {
    const { refresher, reads, numbers, flush } = refresherWithHeldReads()
    const stale = link(99, { readAt: 0 })
    const unread = [1, 2, 3, 4, 5, 6].map((number) => link(number))

    refresher.refreshUnread([stale, ...unread])
    for (let index = 0; index < unread.length; index += 1) {
      reads[index]?.answer(ok(null))
      await flush()
    }

    expect(numbers()).toEqual([1, 2, 3, 4])
    expect(numbers()).toHaveLength(MAX_UNREAD_REFRESHES_PER_SUMMARIES)
  })
})
