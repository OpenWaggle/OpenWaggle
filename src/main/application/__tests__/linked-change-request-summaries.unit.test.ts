import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestSnapshot } from '@shared/types/linked-change-request'
import { linkedChangeRequestKey, parseChangeRequestUrl } from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import { startChangeRequestWatch, stopChangeRequestWatch } from '../change-request-watch'
import {
  linkChangeRequest,
  listLinkedChangeRequestSummaries,
  updateLinkedChangeRequestSnapshot,
} from '../linked-change-requests'
import { runLinks, useLinkDatabase } from './linked-change-requests.test-support'

const OTHER = SessionId('other')
const BRANCH_URL = 'https://github.com/o/r/pull/1'
const CREATED_URL = 'https://github.com/o/r/pull/2'
const PERSON_URL = 'https://github.com/o/r/pull/3'

function identityOf(url: string) {
  const identity = parseChangeRequestUrl(url)
  if (!identity) throw new Error(`${url} did not parse.`)
  return identity
}

function snapshot(state: LinkedChangeRequestSnapshot['state']) {
  const value: LinkedChangeRequestSnapshot = {
    title: 'Links',
    state,
    headRef: 'feature',
    baseRef: 'main',
    checks: null,
    reviewDecision: null,
    unresolvedCommentCount: null,
    updatedAt: null,
    readAt: 1,
  }
  return value
}

const setState = (url: string, state: LinkedChangeRequestSnapshot['state']) =>
  runLinks(updateLinkedChangeRequestSnapshot(identityOf(url), snapshot(state)))

/** What the watch poller records after a read that found checks running, or none. */
const recordWatchRead = (url: string, checksRunning: boolean) =>
  runLinks(
    Effect.gen(function* () {
      const repository = yield* ChangeRequestWatchRepository
      yield* repository.saveRead(
        { sessionId: OTHER, key: linkedChangeRequestKey(identityOf(url)), kind: 'change-request' },
        {
          stateJson: null,
          pendingJson: null,
          ending: null,
          checksRunning,
          failedReads: 0,
          nextReadAt: 0,
          now: 1,
        },
      )
    }),
  )

async function summaryOfOther() {
  const { summaries } = await runLinks(listLinkedChangeRequestSummaries([OTHER]))
  return summaries[0]
}

describe('Linked change request summaries', () => {
  useLinkDatabase()

  afterEach(() => {
    vi.useRealTimers()
  })

  it("names the Session's own open request as its main one, then the newest", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    for (const [time, url, source] of [
      [1_000, PERSON_URL, 'person'],
      [2_000, CREATED_URL, 'agent-tool'],
      [3_000, BRANCH_URL, 'person'],
    ] as const) {
      vi.setSystemTime(time)
      await runLinks(linkChangeRequest(OTHER, { url }, source))
    }

    // Over two the person linked, the one the Session created comes first.
    expect((await summaryOfOther())?.mainKey).toBe('github:github.com/o/r#2')
    // An open request comes before a merged one, whoever linked it; then the newest link.
    await setState(CREATED_URL, 'merged')
    expect((await summaryOfOther())?.mainKey).toBe('github:github.com/o/r#1')
    expect((await summaryOfOther())?.requests).toHaveLength(3)
  })

  // QA: a Session linking #674, #736 and a plain link drew the neutral link glyph.
  it('ranks a plain link last, behind a merged request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000)
    await runLinks(linkChangeRequest(OTHER, { url: CREATED_URL }, 'agent-tool'))
    await setState(CREATED_URL, 'merged')
    vi.setSystemTime(2_000)
    await runLinks(linkChangeRequest(OTHER, { url: 'https://git.example.org/notes' }, 'branch'))
    vi.setSystemTime(3_000)
    await runLinks(linkChangeRequest(OTHER, { url: 'https://github.com/o/r/issues/9' }, 'branch'))

    expect((await summaryOfOther())?.mainKey).toBe('github:github.com/o/r#2')
    expect((await summaryOfOther())?.requests).toHaveLength(3)
  })

  it('takes the branch request over a newer one the Session created', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000)
    await runLinks(linkChangeRequest(OTHER, { url: BRANCH_URL }, 'branch'))
    vi.setSystemTime(2_000)
    await runLinks(linkChangeRequest(OTHER, { url: CREATED_URL }, 'composer'))

    expect((await summaryOfOther())?.mainKey).toBe('github:github.com/o/r#1')
  })

  it('says the agent works while checks run only for a watched open request', async () => {
    await runLinks(linkChangeRequest(OTHER, { url: PERSON_URL }, 'person'))
    await runLinks(
      startChangeRequestWatch(
        OTHER,
        { url: BRANCH_URL },
        { until: 'closed', startedBy: 'agent-tool' },
      ),
    )
    expect((await summaryOfOther())?.workingWhileChecksRun).toBe(false)

    await recordWatchRead(BRANCH_URL, true)
    expect((await summaryOfOther())?.workingWhileChecksRun).toBe(true)

    await setState(BRANCH_URL, 'closed')
    expect((await summaryOfOther())?.workingWhileChecksRun).toBe(false)

    await setState(BRANCH_URL, 'open')
    await runLinks(stopChangeRequestWatch(OTHER, { url: BRANCH_URL }))
    expect((await summaryOfOther())?.workingWhileChecksRun).toBe(false)
  })
})
