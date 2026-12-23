import { SessionId } from '@shared/types/brand'
import type * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { HostUiLinkedChangeRequestChannel } from '@shared/types/host-ui-revision-40'
import type { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import type { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import {
  listSessionChangeRequestWatches,
  startChangeRequestWatch,
  stopChangeRequestWatch,
} from '../change-request-watch'
import { dispatchHostUiLinkedChangeRequestOperation } from '../host-ui-linked-change-request-dispatcher'
import { listSessionLinkedChangeRequests } from '../linked-change-requests'
import {
  changedSessions,
  REQUEST_URL,
  runLinks,
  useLinkDatabase,
} from './linked-change-requests.test-support'

function dispatch(channel: HostUiLinkedChangeRequestChannel, args: readonly unknown[]) {
  const operation: Effect.Effect<
    unknown,
    unknown,
    LinkedChangeRequestRepository | ChangeRequestWatchRepository
  > = dispatchHostUiLinkedChangeRequestOperation(channel, args)
  return runLinks(operation)
}

const watchClosed = (session: string) =>
  runLinks(
    startChangeRequestWatch(
      SessionId(session),
      { url: REQUEST_URL },
      { until: 'closed', startedBy: 'agent-tool' },
    ),
  )

const summaries = (session: string) => runLinks(listSessionChangeRequestWatches(SessionId(session)))

describe('Starting and stopping Change request watches', () => {
  useLinkDatabase()

  it('links an unlinked request first, and restarting changes the end condition', async () => {
    const started = await watchClosed('other')
    expect(started).toMatchObject({
      status: 'started',
      link: { source: 'agent-tool', watch: { until: 'closed', startedBy: 'agent-tool' } },
    })
    const restarted = await runLinks(
      startChangeRequestWatch(
        SessionId('other'),
        { url: REQUEST_URL },
        { until: 'checks', startedBy: 'person' },
      ),
    )
    expect(restarted).toMatchObject({ status: 'updated', watch: { until: 'checks' } })
    expect(await summaries('other')).toHaveLength(1)
    const [link] = await runLinks(listSessionLinkedChangeRequests(SessionId('other')))
    expect(link?.watch).toMatchObject({ until: 'checks', startedBy: 'agent-tool' })
    expect(changedSessions()).toContain('other')

    expect(
      await runLinks(stopChangeRequestWatch(SessionId('other'), { url: REQUEST_URL })),
    ).toEqual({ status: 'stopped' })
    expect(await summaries('other')).toEqual([])
    expect(await runLinks(listSessionLinkedChangeRequests(SessionId('other')))).toHaveLength(1)
  })

  it('starts and stops a watch for the person through its Host channels', async () => {
    const target = { url: REQUEST_URL }
    const started = await dispatch('change-request-watch:start', ['other', target, 'checks'])
    expect(started).toMatchObject({
      status: 'started',
      link: { source: 'person', watch: { until: 'checks', startedBy: 'person' } },
    })
    await expect(
      dispatch('change-request-watch:start', ['other', target, 'forever']),
    ).rejects.toThrow()
    expect(await dispatch('change-request-watch:stop', ['other', target])).toEqual({
      status: 'stopped',
    })
  })

  it('refuses a request OpenWaggle cannot watch', async () => {
    const result = await runLinks(
      startChangeRequestWatch(
        SessionId('other'),
        { url: 'https://bitbucket.org/o/r/pull-requests/3' },
        { until: 'closed', startedBy: 'person' },
      ),
    )
    expect(result).toMatchObject({ status: 'refused' })
  })
})
