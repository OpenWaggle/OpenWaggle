import { SessionId } from '@shared/types/brand'
import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestSummaries,
} from '@shared/types/linked-change-request'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestChecks, useChangeRequestConversation } from '../change-request-reads'
import {
  useLinkedChangeRequestActions,
  useLinkedChangeRequestSummaries,
  useSessionLinkedChangeRequests,
} from '../linked-change-requests'

type HostListener = (event: {
  readonly cursor: { readonly hostInstanceId: string; readonly sequence: number }
  readonly timestamp: number
  readonly payload: SessionHostEventPayload
}) => void

const mocks = vi.hoisted(() => ({
  hostListeners: new Set<HostListener>(),
  resyncListeners: new Set<() => void>(),
  listLinkedChangeRequests: vi.fn(),
  listLinkedChangeRequestSummaries: vi.fn(),
  readChangeRequest: vi.fn(),
  linkChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listLinkedChangeRequests: mocks.listLinkedChangeRequests,
    listLinkedChangeRequestSummaries: mocks.listLinkedChangeRequestSummaries,
    readChangeRequest: mocks.readChangeRequest,
    linkChangeRequest: mocks.linkChangeRequest,
    onSessionHostEvent: (listener: HostListener) => {
      mocks.hostListeners.add(listener)
      return () => mocks.hostListeners.delete(listener)
    },
    onSessionHostResyncRequired: (listener: () => void) => {
      mocks.resyncListeners.add(listener)
      return () => mocks.resyncListeners.delete(listener)
    },
  }),
}))

const URL = 'https://github.com/o/r/pull/12'
const SESSION = SessionId('s1')

const LINK: LinkedChangeRequest = {
  sessionId: SESSION,
  key: 'github:github.com/o/r#12',
  identity: {
    provider: 'github',
    host: 'github.com',
    owner: 'o',
    repository: 'r',
    number: 12,
    url: URL,
  },
  source: 'branch',
  linkedAt: 1,
  snapshot: {
    title: 'Add links',
    state: 'draft',
    headRef: 'feature',
    baseRef: 'main',
    checks: { passed: 2, failed: 0, pending: 1, failedNames: [] },
    reviewDecision: 'review-required',
    unresolvedCommentCount: 0,
    updatedAt: 1,
    readAt: 2,
  },
  watch: { until: 'checks', startedBy: 'person', startedAt: 3, checksRunning: true },
}

const SUMMARIES: LinkedChangeRequestSummaries = {
  summaries: [
    {
      sessionId: SESSION,
      requests: [
        {
          key: LINK.key,
          url: URL,
          provider: 'github',
          number: 12,
          title: 'Add links',
          state: 'draft',
          failedChecks: 0,
          reviewDecision: 'review-required',
          watch: LINK.watch,
        },
      ],
      mainKey: LINK.key,
      workingWhileChecksRun: true,
    },
  ],
  truncated: false,
}

const CHECKS: ChangeRequestChecks = { headCommit: 'abc', state: 'pending', checks: [] }
const ACTIVITY: ChangeRequestActivity = {
  conversation: [],
  reviewThreads: [],
  timeline: [],
  truncated: false,
}
const SECTIONS = { checks: CHECKS, conversation: ACTIVITY }

let sequence = 0

/** Lets a read an event would start begin, so a test can say none did. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))

function changed(sessionId: string) {
  sequence += 1
  act(() => {
    for (const listener of mocks.hostListeners) {
      listener({
        cursor: { hostInstanceId: 'host', sequence },
        timestamp: 1,
        payload: { kind: 'session-change-requests-changed', sessionId },
      })
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.hostListeners.clear()
  mocks.resyncListeners.clear()
  mocks.listLinkedChangeRequests.mockResolvedValue([LINK])
  mocks.listLinkedChangeRequestSummaries.mockResolvedValue(SUMMARIES)
  mocks.readChangeRequest.mockImplementation(
    async (_target: unknown, section: keyof typeof SECTIONS) => ({
      section,
      outcome: { ok: true, value: SECTIONS[section] },
    }),
  )
})

describe('Linked change request queries', () => {
  it("reads one Session's links again only when the Host names that Session", async () => {
    const { result } = renderHookWithQueryClient(() => useSessionLinkedChangeRequests(SESSION))
    await waitFor(() => expect(result.current.loaded).toBe(true))
    expect(result.current.requests).toEqual([
      expect.objectContaining({
        url: URL,
        repository: 'o/r',
        number: 12,
        title: 'Add links',
        state: 'draft',
        draft: true,
        checks: { state: 'pending', passed: 2, failed: 0, pending: 1, waiting: 0, failedNames: [] },
        reviewDecision: 'review-required',
        watched: true,
      }),
    ])

    changed('other')
    await settle()
    expect(mocks.listLinkedChangeRequests).toHaveBeenCalledOnce()
    changed(SESSION)
    await waitFor(() => expect(mocks.listLinkedChangeRequests).toHaveBeenCalledTimes(2))
    act(() => {
      for (const listener of mocks.resyncListeners) listener()
    })
    await waitFor(() => expect(mocks.listLinkedChangeRequests).toHaveBeenCalledTimes(3))
  })

  it('reads the links again when a reader mounts after none was listening', async () => {
    const first = renderHookWithQueryClient(() => useSessionLinkedChangeRequests(SESSION))
    await waitFor(() => expect(first.result.current.loaded).toBe(true))
    first.unmount()

    renderHookWithQueryClient(() => useSessionLinkedChangeRequests(SESSION), {
      client: first.client,
    })
    await waitFor(() => expect(mocks.listLinkedChangeRequests).toHaveBeenCalledTimes(2))
  })

  it('reads the summaries of the named Sessions again when one of them changes', async () => {
    const { result } = renderHookWithQueryClient(() =>
      useLinkedChangeRequestSummaries([SessionId('s2'), SESSION, SESSION]),
    )
    await waitFor(() => expect(result.current.loaded).toBe(true))
    expect(mocks.listLinkedChangeRequestSummaries).toHaveBeenCalledWith([SESSION, SessionId('s2')])
    expect(result.current.rows.get(SESSION)).toMatchObject({
      main: { key: LINK.key, state: 'draft' },
      count: 1,
      workingWhileChecksRun: true,
    })

    changed('s3')
    await settle()
    expect(mocks.listLinkedChangeRequestSummaries).toHaveBeenCalledOnce()
    changed('s2')
    await waitFor(() => expect(mocks.listLinkedChangeRequestSummaries).toHaveBeenCalledTimes(2))
  })

  it('says when the summaries read failed', async () => {
    mocks.listLinkedChangeRequestSummaries.mockRejectedValue(new Error('Session Host unreachable'))
    const { result } = renderHookWithQueryClient(() => useLinkedChangeRequestSummaries([SESSION]))

    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(result.current.loaded).toBe(false)
  })

  it.each([
    ['checks', useChangeRequestChecks],
    ['conversation', useChangeRequestConversation],
  ] as const)(
    "reads a request's %s again when a Session linked to it changes",
    async (section, useRead) => {
      const { result } = renderHookWithQueryClient(() => ({
        links: useSessionLinkedChangeRequests(SESSION),
        read: useRead(URL),
      }))
      await waitFor(() =>
        expect(result.current.read.outcome).toEqual({ ok: true, value: SECTIONS[section] }),
      )
      await waitFor(() => expect(result.current.links.loaded).toBe(true))
      expect(mocks.readChangeRequest).toHaveBeenCalledWith({ url: URL }, section)

      changed(SESSION)
      await waitFor(() => expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2))
    },
  )

  it('answers a read the Host never got as a failure to show', async () => {
    mocks.readChangeRequest.mockRejectedValue(
      new Error(
        "Error invoking remote method 'change-request:read': Error: The connected Session Host does not support reading a change request's checks and conversation.",
      ),
    )
    const { result } = renderHookWithQueryClient(() => useChangeRequestChecks(URL))

    await waitFor(() =>
      expect(result.current.outcome).toEqual({
        ok: false,
        code: 'unknown',
        message:
          "The connected Session Host does not support reading a change request's checks and conversation.",
      }),
    )
  })

  it("answers the Host's refusal of a link, and a call that did not reach it", async () => {
    const refusal = { status: 'refused', reason: 'invalid-url', message: 'Paste a web address.' }
    mocks.linkChangeRequest.mockResolvedValueOnce(refusal)
    mocks.linkChangeRequest.mockRejectedValueOnce(new Error('connection lost'))
    const { result } = renderHookWithQueryClient(() => useLinkedChangeRequestActions(SESSION))

    expect(await result.current.link({ url: 'pull 12' })).toEqual(refusal)
    expect(await result.current.link({ url: URL })).toEqual({
      status: 'failed',
      message: 'connection lost',
    })
  })

  it('reads the links again after an answer that changed nothing, not after a refusal', async () => {
    mocks.listLinkedChangeRequests.mockResolvedValue([LINK])
    const { result } = renderHookWithQueryClient(() => ({
      links: useSessionLinkedChangeRequests(SESSION),
      actions: useLinkedChangeRequestActions(SESSION),
    }))
    await waitFor(() => expect(result.current.links.loaded).toBe(true))
    expect(mocks.listLinkedChangeRequests).toHaveBeenCalledTimes(1)

    mocks.linkChangeRequest.mockResolvedValueOnce({ status: 'refused', message: 'No.' })
    await act(() => result.current.actions.link({ url: URL }))
    expect(mocks.listLinkedChangeRequests).toHaveBeenCalledTimes(1)

    // Another window linked it already: what this one shows may be older than that.
    mocks.linkChangeRequest.mockResolvedValueOnce({ status: 'unchanged', link: LINK })
    await act(() => result.current.actions.link({ url: URL }))
    await waitFor(() => expect(mocks.listLinkedChangeRequests).toHaveBeenCalledTimes(2))
  })
})
