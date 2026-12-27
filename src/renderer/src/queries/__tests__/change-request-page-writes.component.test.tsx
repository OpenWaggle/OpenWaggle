import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { act, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestLinkedSessions } from '../change-request-linked-sessions'
import { useChangeRequestImage } from '../change-request-page-sections'
import { useChangeRequestWrite } from '../change-request-page-writes'
import {
  useChangeRequestReviewDraft,
  useChangeRequestReviewDraftActions,
} from '../change-request-review-draft'
import { useWorkOnChangeRequest } from '../change-request-work-on'

/* The Pull requests page's writes, drafts, linked Sessions, images and Work on this (ADR 0108). */

type HostListener = (event: {
  readonly cursor: { readonly hostInstanceId: string; readonly sequence: number }
  readonly timestamp: number
  readonly payload: SessionHostEventPayload
}) => void

const mocks = vi.hoisted(() => ({
  hostListeners: new Set<HostListener>(),
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
  changeRequestReviewDraft: vi.fn(),
  workOnChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
    changeRequestReviewDraft: mocks.changeRequestReviewDraft,
    workOnChangeRequest: mocks.workOnChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    onSessionHostEvent: (listener: HostListener) => {
      mocks.hostListeners.add(listener)
      return () => mocks.hostListeners.delete(listener)
    },
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

const URL = 'https://github.com/o/r/pull/12'
const KEY = 'github:github.com/o/r#12'
const HEAD = 'abc1234'
const SESSION = {
  sessionId: 's1',
  title: 'Fix',
  projectPath: '/p',
  watching: true,
  archived: false,
  onRequestBranch: true,
}

function linksChanged() {
  act(() => {
    for (const listener of mocks.hostListeners) {
      listener({
        cursor: { hostInstanceId: 'host', sequence: 1 },
        timestamp: 1,
        payload: { kind: 'session-change-requests-changed', sessionId: 's1' },
      })
    }
  })
}

/** The store's own action, put back after each test that stubs it, whether or not it passed. */
const SHOW_NOTICE_TOAST = useUIStore.getState().showNoticeToast

afterEach(() => {
  useUIStore.setState({ showNoticeToast: SHOW_NOTICE_TOAST })
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.hostListeners.clear()
  mocks.readChangeRequest.mockResolvedValue({ section: 'detail', outcome: { ok: true } })
  mocks.readChangeRequestLinkedSessions.mockResolvedValue({
    requests: [{ key: KEY, sessions: [SESSION] }],
  })
})

describe('Pull requests page writes and drafts', () => {
  // change-request-page-writes.ts showed nothing of a write the host held for review, and then
  // showed it through showToast, gone after 3.5 s.
  it("shows a done write's notice in a toast that stays 8 s", async () => {
    const notice = 'TanStack Source holds this comment for a maintainer to review.'
    mocks.writeChangeRequest.mockResolvedValueOnce({ status: 'done', detail: null, notice })
    const showNoticeToast = vi.fn(SHOW_NOTICE_TOAST)
    useUIStore.setState({ showNoticeToast })
    const { result } = renderHookWithQueryClient(() => useChangeRequestWrite(URL))

    await result.current.write({ action: 'comment', body: 'Yes' })

    await waitFor(() => expect(useUIStore.getState().toastMessage).toBe(notice))
    expect(showNoticeToast).toHaveBeenCalledWith(notice)
  })

  it('answers a write, reads the request again after it, and never rejects', async () => {
    mocks.writeChangeRequest.mockResolvedValueOnce({ status: 'done', detail: null })
    mocks.writeChangeRequest.mockRejectedValueOnce(new Error('Host gone'))
    const { result, client } = renderHookWithQueryClient(() => useChangeRequestWrite(URL))
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    const done = await result.current.write({ action: 'reply', threadId: 't', body: 'Yes' })
    const failed = await result.current.write({ action: 'close' })

    expect(done).toEqual({ status: 'done', detail: null })
    expect(failed).toMatchObject({ status: 'failed', code: 'unknown' })
    expect(mocks.writeChangeRequest).toHaveBeenCalledWith(
      { url: URL },
      {
        action: 'reply',
        threadId: 't',
        body: 'Yes',
      },
    )
    expect(invalidate).toHaveBeenCalled()
  })

  it('reads the draft against the head shown and shows what each change saved', async () => {
    const draft = { body: 'Hi', comments: [], outdated: false }
    mocks.changeRequestReviewDraft.mockResolvedValueOnce({ status: 'saved', draft: null })
    mocks.changeRequestReviewDraft.mockResolvedValueOnce({ status: 'saved', draft })
    const { result } = renderHookWithQueryClient(() => ({
      read: useChangeRequestReviewDraft(URL, HEAD),
      actions: useChangeRequestReviewDraftActions(URL, HEAD),
    }))

    await waitFor(() => expect(result.current.read.loaded).toBe(true))
    await act(() => result.current.actions.setBody('Hi'))

    expect(mocks.changeRequestReviewDraft).toHaveBeenNthCalledWith(
      1,
      { url: URL },
      {
        op: 'read',
        headCommit: HEAD,
      },
    )
    expect(mocks.changeRequestReviewDraft).toHaveBeenNthCalledWith(
      2,
      { url: URL },
      {
        op: 'set-body',
        body: 'Hi',
        headCommit: HEAD,
      },
    )
    await waitFor(() => expect(result.current.read.draft).toEqual(draft))
  })

  it('names the Sessions linking each request and reads them again when links change', async () => {
    const { result } = renderHookWithQueryClient(() => useChangeRequestLinkedSessions([KEY]))

    await waitFor(() => expect(result.current.sessionsOf(KEY)).toEqual([SESSION]))
    expect(result.current.sessionsOf('github:github.com/o/r#1')).toEqual([])
    linksChanged()

    await waitFor(() => expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(2))
  })

  it('asks for one image of a comment, and nothing without an address', async () => {
    const source = 'https://github.com/user-attachments/assets/1'
    renderHookWithQueryClient(() => ({
      image: useChangeRequestImage(URL, source, 'IC_1'),
      none: useChangeRequestImage(URL, null),
    }))

    await waitFor(() => expect(mocks.readChangeRequest).toHaveBeenCalledTimes(1))
    expect(mocks.readChangeRequest).toHaveBeenCalledWith(
      { url: URL },
      { section: 'image', source, subjectId: 'IC_1' },
    )
  })

  it('starts work on a request and answers a refusal when the Host is unreachable', async () => {
    const started = { status: 'started', sessionId: 's2', projectPath: '/p', branch: 'b' }
    mocks.workOnChangeRequest.mockResolvedValueOnce({ ...started, pushesToRequest: true })
    mocks.workOnChangeRequest.mockRejectedValueOnce(new Error('Host gone'))
    const { result } = renderHookWithQueryClient(() => useWorkOnChangeRequest())

    await expect(result.current.start(URL)).resolves.toMatchObject(started)
    await expect(result.current.start(URL)).resolves.toMatchObject({ status: 'refused' })
    expect(mocks.workOnChangeRequest).toHaveBeenCalledWith({ url: URL })
  })
})
