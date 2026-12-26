import { SessionId } from '@shared/types/brand'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestLinkedSessions } from '../change-request-linked-sessions'

/* The Sessions linking the Pull requests page's rows (story 37), as the rows change. */

const mocks = vi.hoisted(() => ({ readChangeRequestLinkedSessions: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

const SESSION: ChangeRequestLinkedSession = {
  sessionId: SessionId('s-1'),
  title: 'Fix the parser',
  projectPath: '/work/jotter',
  watching: true,
  archived: false,
  onRequestBranch: true,
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the rows’ linked Sessions', () => {
  it('keeps showing a row’s Sessions while another set of rows is read', async () => {
    mocks.readChangeRequestLinkedSessions.mockResolvedValueOnce({
      requests: [{ key: 'a', sessions: [SESSION] }],
    })
    const { result, rerender } = renderHookWithQueryClient(
      (keys: readonly string[]) => useChangeRequestLinkedSessions(keys),
      { initialProps: ['a'] },
    )
    await waitFor(() => expect(result.current.sessionsOf('a')).toEqual([SESSION]))
    // A row joins the list: the read of the new set never answers.
    mocks.readChangeRequestLinkedSessions.mockImplementation(() => new Promise(() => undefined))

    rerender(['a', 'b'])

    expect(mocks.readChangeRequestLinkedSessions).toHaveBeenLastCalledWith(['a', 'b'])
    expect(result.current.sessionsOf('a')).toEqual([SESSION])
    expect(result.current.sessionsOf('b')).toEqual([])
  })
})
