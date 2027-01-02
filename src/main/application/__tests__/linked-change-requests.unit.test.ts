import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it, vi } from 'vitest'
import { LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS } from '@shared/schemas/linked-change-request'
import type { LinkedChangeRequestSnapshot } from '@shared/types/linked-change-request'
import { parseChangeRequestUrl } from '@shared/utils/change-request-url'
import type { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import type { LinkedIssueRepository } from '../../ports/linked-issue-repository'
import type { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import { copySessionChangeRequestLinks } from '../../adapters/sqlite-session-change-request-link-copy'
import { dispatchHostUiLinkedChangeRequestOperation } from '../host-ui-linked-change-request-dispatcher'
import {
  linkChangeRequest,
  listLinkedChangeRequestSummaries,
  unlinkChangeRequest,
  updateLinkedChangeRequestSnapshot,
} from '../linked-change-requests'
import {
  changedSessions,
  forgetChangedSessions,
  linkedUrls,
  REQUEST_URL,
  resetStatementCount,
  runLinks,
  statementCount,
  useLinkDatabase,
} from './linked-change-requests.test-support'

describe('Linked change requests', () => {
  useLinkDatabase()

  it('links a URL the person pasted once, and tells the windows once', async () => {
    const linking: Effect.Effect<
      unknown,
      unknown,
      LinkedChangeRequestRepository | LinkedIssueRepository | ChangeRequestWatchRepository
    > = dispatchHostUiLinkedChangeRequestOperation('linked-change-requests:link', [
      'other',
      { url: `${REQUEST_URL}/files` },
    ])
    const first = await runLinks(linking)
    const again = await runLinks(
      linkChangeRequest(SessionId('other'), { url: REQUEST_URL }, 'agent-tool'),
    )

    expect(first).toMatchObject({ status: 'linked', link: { source: 'person' } })
    expect(again).toMatchObject({ status: 'unchanged', link: { source: 'person' } })
    expect(await linkedUrls('other')).toEqual([REQUEST_URL])
    expect(changedSessions()).toEqual(['other'])
  })

  it('refuses text that is not a web address, and a Session that does not exist', async () => {
    expect(
      await runLinks(linkChangeRequest(SessionId('other'), { url: 'pull 12' }, 'person')),
    ).toMatchObject({ status: 'refused', reason: 'invalid-url' })
    expect(
      await runLinks(linkChangeRequest(SessionId('missing'), { url: REQUEST_URL }, 'person')),
    ).toMatchObject({ status: 'refused', reason: 'session-not-found' })
  })

  it('refuses a link past 50 in one Session', async () => {
    for (let number = 1; number <= 50; number += 1) {
      await runLinks(
        linkChangeRequest(
          SessionId('other'),
          { url: `https://github.com/o/r/pull/${number}` },
          'person',
        ),
      )
    }
    const refused = await runLinks(
      linkChangeRequest(SessionId('other'), { url: 'https://github.com/o/r/pull/51' }, 'person'),
    )

    expect(refused).toMatchObject({ status: 'refused', reason: 'limit-reached' })
    expect(await linkedUrls('other')).toHaveLength(50)
  })

  it('reads every Session’s links in one statement, however many Sessions there are', async () => {
    for (const sessionId of ['worker', 'local', 'other']) {
      await runLinks(linkChangeRequest(SessionId(sessionId), { url: REQUEST_URL }, 'person'))
    }
    resetStatementCount()
    const every = await runLinks(listLinkedChangeRequestSummaries(null))
    const everyStatements = statementCount()
    resetStatementCount()
    const named = await runLinks(
      listLinkedChangeRequestSummaries([SessionId('local'), SessionId('other')]),
    )

    expect(everyStatements).toBe(1)
    expect(statementCount()).toBe(1)
    expect(every.truncated).toBe(false)
    expect(every.summaries.map((summary) => summary.sessionId).toSorted()).toEqual([
      'local',
      'other',
      'worker',
    ])
    expect(named.summaries.map((summary) => summary.sessionId)).toEqual(['local', 'other'])
    expect(named.summaries[0]?.requests).toEqual([
      {
        key: 'github:github.com/o/r#12',
        url: REQUEST_URL,
        provider: 'github',
        number: 12,
        title: null,
        state: null,
        failedChecks: null,
        reviewDecision: null,
        watch: null,
      },
    ])
  })

  it('writes a snapshot to every link of the request and tells each of their Sessions', async () => {
    await runLinks(linkChangeRequest(SessionId('worker'), { url: REQUEST_URL }, 'person'))
    await runLinks(linkChangeRequest(SessionId('other'), { url: REQUEST_URL }, 'agent-tool'))
    forgetChangedSessions()
    const snapshot: LinkedChangeRequestSnapshot = {
      title: 'Add links',
      state: 'merged',
      headRef: 'feature',
      baseRef: 'main',
      checks: { passed: 3, failed: 1, pending: 0, failedNames: ['lint'] },
      reviewDecision: 'approved',
      unresolvedCommentCount: 2,
      updatedAt: 5,
      readAt: 6,
    }
    const identity = parseChangeRequestUrl(REQUEST_URL)
    if (!identity) throw new Error('The request URL did not parse.')
    await runLinks(updateLinkedChangeRequestSnapshot(identity, snapshot))
    await runLinks(updateLinkedChangeRequestSnapshot(identity, snapshot))
    const summaries = await runLinks(listLinkedChangeRequestSummaries(null))

    expect(changedSessions().toSorted()).toEqual(['other', 'worker'])
    expect(summaries.summaries.flatMap((summary) => summary.requests)).toMatchObject([
      { state: 'merged', failedChecks: 1, reviewDecision: 'approved' },
      { state: 'merged', failedChecks: 1, reviewDecision: 'approved' },
    ])
  })

  it('leaves an unlinked request’s snapshot alone and tells no window of it', async () => {
    await runLinks(linkChangeRequest(SessionId('worker'), { url: REQUEST_URL }, 'person'))
    await runLinks(unlinkChangeRequest(SessionId('worker'), { url: REQUEST_URL }))
    forgetChangedSessions()
    const identity = parseChangeRequestUrl(REQUEST_URL)
    if (!identity) throw new Error('The request URL did not parse.')

    const told = await runLinks(
      updateLinkedChangeRequestSnapshot(identity, {
        title: 'Add links',
        state: 'merged',
        headRef: 'feature',
        baseRef: 'main',
        checks: null,
        reviewDecision: null,
        unresolvedCommentCount: null,
        updatedAt: 5,
        readAt: 6,
      }),
    )

    expect(told).toEqual([])
    expect(changedSessions()).toEqual([])
  })

  it('copies the source Session’s links to a fork or clone, dismissed ones included', async () => {
    await runLinks(linkChangeRequest(SessionId('worker'), { url: REQUEST_URL }, 'person'))
    await runLinks(
      linkChangeRequest(SessionId('worker'), { url: 'https://github.com/o/r/pull/13' }, 'person'),
    )
    await runLinks(
      unlinkChangeRequest(SessionId('worker'), { url: 'https://github.com/o/r/pull/13' }),
    )
    await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* copySessionChangeRequestLinks(
          sql,
          { operation: 'fork', sourceSessionId: 'worker' },
          'fork',
        )
      }),
    )
    // The dismissed link came along: a branch lookup in the copy does not restore it.
    const branchInFork = await runLinks(
      linkChangeRequest(SessionId('fork'), { url: 'https://github.com/o/r/pull/13' }, 'branch'),
    )

    expect(await linkedUrls('fork')).toEqual([REQUEST_URL])
    expect(branchInFork).toEqual({ status: 'dismissed' })
  })

  it('deletes a Session’s links with the Session', async () => {
    await runLinks(linkChangeRequest(SessionId('other'), { url: REQUEST_URL }, 'person'))
    await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`DELETE FROM sessions WHERE id = ${'other'}`
      }),
    )

    expect(await runLinks(listLinkedChangeRequestSummaries(null))).toEqual({
      summaries: [],
      truncated: false,
    })
  })

  it('refuses a supplied identity whose URL is not a web address, and keys one by its URL', async () => {
    const identity = { provider: 'github', host: 'github.com', owner: 'o', repository: 'r' }
    const link = (target: object) => {
      const linking: Effect.Effect<
        unknown,
        unknown,
        LinkedChangeRequestRepository | LinkedIssueRepository | ChangeRequestWatchRepository
      > = dispatchHostUiLinkedChangeRequestOperation('linked-change-requests:link', [
        'other',
        target,
      ])
      return runLinks(linking)
    }

    expect(await link({ ...identity, number: 12, url: 'javascript:alert(1)' })).toMatchObject({
      status: 'refused',
      reason: 'invalid-url',
    })
    expect(await link({ ...identity, number: 99, url: REQUEST_URL })).toMatchObject({
      status: 'linked',
      link: { key: 'github:github.com/o/r#12', identity: { number: 12 } },
    })
  })

  it('records when a branch lookup read the request, and tells windows only of new content', async () => {
    const now = vi.spyOn(Date, 'now')
    const branch = (at: number) => {
      now.mockReturnValue(at)
      return runLinks(
        linkChangeRequest(SessionId('other'), { url: REQUEST_URL }, 'branch', { title: 'Same' }),
      )
    }
    try {
      await branch(1000)
      forgetChangedSessions()
      // Status polls read every few seconds: an unchanged read soon after writes nothing.
      const soon = await branch(2000)
      const later = await branch(1000 + 5 * 60_000)

      expect(soon).toMatchObject({ status: 'unchanged', link: { snapshot: { readAt: 1000 } } })
      expect(later).toMatchObject({
        status: 'unchanged',
        link: { snapshot: { readAt: 1000 + 5 * 60_000 } },
      })
      expect(changedSessions()).toEqual([])
    } finally {
      now.mockRestore()
    }
  })

  it('reads at most the bound of Sessions when none are named, the most recent, and says so', async () => {
    await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.withTransaction(
          Effect.gen(function* () {
            for (let index = 0; index <= LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS; index += 1) {
              const id = `bulk-${index}`
              yield* sql`
                INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at)
                VALUES (${id}, ${`pi-${id}`}, ${id}, ${1}, ${10 + index})
              `
              yield* sql`
                INSERT INTO session_change_request_links (
                  session_id, request_key, url, source, linked_at
                ) VALUES (${id}, ${`url:${REQUEST_URL}`}, ${REQUEST_URL}, ${'person'}, ${1})
              `
            }
          }),
        )
      }),
    )
    const every = await runLinks(listLinkedChangeRequestSummaries(null))

    expect(every.truncated).toBe(true)
    expect(every.summaries).toHaveLength(LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS)
    // The least recently updated Session is the one left out.
    expect(every.summaries.map((summary) => summary.sessionId)).not.toContain('bulk-0')
  })
})
