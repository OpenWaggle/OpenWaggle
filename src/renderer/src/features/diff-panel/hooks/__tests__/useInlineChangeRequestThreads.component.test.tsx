import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/shared/lib/ipc'
import { useInlineChangeRequestThreads } from '../useInlineChangeRequestThreads'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: vi.fn(),
    writeChangeRequest: vi.fn(),
    changeRequestReviewDraft: vi.fn(),
  }),
}))

const PR_URL = 'https://github.com/org/repo/pull/42'

describe('useInlineChangeRequestThreads', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(api.readChangeRequest).mockResolvedValue({
      section: 'conversation',
      outcome: {
        ok: true,
        value: {
          reviewThreads: [
            {
              id: 'thread-1',
              path: 'src/app.ts',
              line: 10,
              side: 'right',
              resolved: false,
              outdated: false,
              comments: [
                {
                  id: 'c-1',
                  kind: 'review-comment',
                  author: { login: 'alice' },
                  body: 'Please check edge case.',
                  createdAt: '2026-04-01T10:00:00Z',
                  editedAt: null,
                  url: null,
                },
              ],
            },
          ],
          conversation: [],
          timeline: [],
          truncated: false,
        },
      },
    })
    vi.mocked(api.changeRequestReviewDraft).mockResolvedValue({
      status: 'saved',
      draft: null,
    })
  })

  it('skips draft reads when loadDrafts is false', async () => {
    const { result } = renderHook(() =>
      useInlineChangeRequestThreads({ url: PR_URL, headCommit: 'abc123', loadDrafts: false }),
    )

    await waitFor(() => expect(result.current.threads).toHaveLength(1))
    expect(api.changeRequestReviewDraft).not.toHaveBeenCalled()
  })

  it('supports sequential replies and updates threads optimistically', async () => {
    vi.mocked(api.writeChangeRequest).mockResolvedValue({
      status: 'done',
      detail: null,
    })
    const { result } = renderHook(() =>
      useInlineChangeRequestThreads({ url: PR_URL, headCommit: 'abc123' }),
    )
    await waitFor(() => expect(result.current.threads).toHaveLength(1))

    let firstResult: { readonly ok: boolean } | undefined
    await act(async () => {
      firstResult = await result.current.replyToThread('thread-1', 'First reply')
    })
    expect(firstResult?.ok).toBe(true)

    let secondResult: { readonly ok: boolean } | undefined
    await act(async () => {
      secondResult = await result.current.replyToThread('thread-1', 'Second reply')
    })
    expect(secondResult?.ok).toBe(true)
    expect(api.writeChangeRequest).toHaveBeenCalledTimes(2)
  })
})
