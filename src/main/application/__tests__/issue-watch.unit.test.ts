import { SessionId } from '@shared/types/brand'
import type { HostUiLinkedChangeRequestChannel } from '@shared/types/host-ui-revision-41'
import type * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import type { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import type { LinkedIssueRepository } from '../../ports/linked-issue-repository'
import { dispatchHostUiLinkedChangeRequestOperation } from '../host-ui-linked-change-request-dispatcher'
import { listSessionChangeRequestWatches } from '../change-request-watch'
import { listSessionLinkedIssues } from '../linked-issues'
import {
  changedSessions,
  REQUEST_URL,
  runLinks,
  useLinkDatabase,
} from './linked-change-requests.test-support'

const ISSUE_URL = 'https://gitlab.example.test/acme/widgets/-/issues/7'

function dispatch(channel: HostUiLinkedChangeRequestChannel, args: readonly unknown[]) {
  const operation: Effect.Effect<
    unknown,
    unknown,
    LinkedChangeRequestRepository | LinkedIssueRepository | ChangeRequestWatchRepository
  > = dispatchHostUiLinkedChangeRequestOperation(channel, args)
  return runLinks(operation)
}

const issueWatch = () =>
  runLinks(listSessionLinkedIssues(SessionId('other'))).then((links) => links[0]?.watch ?? null)

describe('The watch of an issue through the Change request watch channels', () => {
  useLinkDatabase()

  it("starts an issue's watch for an issue's address, linking it first, and stops it", async () => {
    const started = await dispatch('change-request-watch:start', [
      'other',
      { url: ISSUE_URL },
      'checks',
    ])

    // The end condition of a request's watch means nothing to an issue.
    expect(started).toMatchObject({
      status: 'started',
      link: { source: 'person', identity: { tracker: 'gitlab', number: 7 } },
      watch: { startedBy: 'person', lastReadAt: null },
    })
    expect(await issueWatch()).toMatchObject({ startedBy: 'person' })
    expect(
      await dispatch('change-request-watch:start', ['other', { url: ISSUE_URL }, 'closed']),
    ).toMatchObject({ status: 'unchanged' })
    // Neither a request's watches nor its links hold an issue.
    expect(await runLinks(listSessionChangeRequestWatches(SessionId('other')))).toEqual([])

    expect(await dispatch('change-request-watch:stop', ['other', { url: ISSUE_URL }])).toEqual({
      status: 'stopped',
    })
    expect(await dispatch('change-request-watch:stop', ['other', { url: ISSUE_URL }])).toEqual({
      status: 'not-watched',
    })
    expect(await issueWatch()).toBeNull()
    expect(await runLinks(listSessionLinkedIssues(SessionId('other')))).toHaveLength(1)
  })

  it("still starts a request's watch for a request's address", async () => {
    const started = await dispatch('change-request-watch:start', [
      'other',
      { url: REQUEST_URL },
      'checks',
    ])

    expect(started).toMatchObject({ status: 'started', watch: { until: 'checks' } })
    expect(await issueWatch()).toBeNull()
    expect(changedSessions()).toContain('other')
  })
})
