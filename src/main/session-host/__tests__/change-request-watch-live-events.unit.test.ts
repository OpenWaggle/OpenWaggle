import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import {
  runLinks,
  useLinkDatabase,
} from '../../application/__tests__/linked-change-requests.test-support'
import { startChangeRequestWatch } from '../../application/change-request-watch'
import { fakeRequest } from '../../domain/change-request-watch/__tests__/watch-test-support'
import { pollerHarness } from './change-request-watch-poller.test-support'

const SOURCE_URL = 'https://source.tanstack.com/@acme/app/pull/7'
const SOURCE_REQUEST = {
  repository: {
    provider: 'tanstack-source',
    host: 'source.tanstack.com',
    owner: 'acme',
    repository: 'app',
  },
  number: 7,
} as const

function watchSource(session: string, until: 'closed' | 'checks' = 'closed') {
  return runLinks(
    startChangeRequestWatch(
      SessionId(session),
      { url: SOURCE_URL },
      { until, startedBy: 'agent-tool' },
    ),
  )
}

const summaryReads = (harness: ReturnType<typeof pollerHarness>) =>
  harness.calls.filter((call) => call.method === 'summary').length

describe('Change request watches on a host with live events', () => {
  useLinkDatabase()

  it('reads a TanStack Source request it watches', async () => {
    const harness = pollerHarness(fakeRequest())
    await watchSource('other')

    await harness.tick()

    expect(summaryReads(harness)).toBe(1)
  })

  it("holds the request's live events open on every pass while a watch reads it", async () => {
    const harness = pollerHarness(fakeRequest())
    await watchSource('other')

    await harness.tick()
    await harness.tick()

    expect(harness.holds.map((hold) => hold.key)).toEqual(['acme/app#7', 'acme/app#7'])
    // Longer than a pass, so one slow pass does not close the stream.
    expect(harness.holds[0]?.ms).toBeGreaterThan(30_000)
  })

  it('reads at once when the host says the request changed, before the poll is due', async () => {
    const harness = pollerHarness(fakeRequest())
    await watchSource('other')
    await harness.tick()
    await harness.tick()
    expect(summaryReads(harness)).toBe(1)

    harness.readNow(SOURCE_REQUEST)
    await harness.tick()
    expect(summaryReads(harness)).toBe(2)

    // One event, one read: the next pass waits for the poll again.
    await harness.tick()
    expect(summaryReads(harness)).toBe(2)
  })

  it('reads nothing for an event about a request no watch reads', async () => {
    const harness = pollerHarness(fakeRequest())
    await watchSource('other')
    await harness.tick()

    harness.readNow({ ...SOURCE_REQUEST, number: 8 })
    await harness.tick()

    expect(summaryReads(harness)).toBe(1)
  })
})
