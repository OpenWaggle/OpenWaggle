import { SessionId } from '@shared/types/brand'
import { renderHook } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import {
  getWorkspaceLifecycleMocks,
  loadUseWorkspaceLifecycle,
  resetWorkspaceLifecycleMocks,
} from './useWorkspaceLifecycle.test-harness'

const lifecycleMocks = getWorkspaceLifecycleMocks()

/*
 * Issue 547: after a reload the chat store has no Session on the first commit, while the chat
 * route already reads the routed one. The shell refreshes a tree only once it names a Session.
 */
describe("useWorkspaceLifecycle Session's tree refresh", () => {
  let useWorkspaceLifecycle: Awaited<
    ReturnType<typeof loadUseWorkspaceLifecycle>
  >['useWorkspaceLifecycle']

  // The hook's module graph is large and cold the first time: import it once, under a deadline.
  beforeAll(async () => {
    ;({ useWorkspaceLifecycle } = await loadUseWorkspaceLifecycle())
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    resetWorkspaceLifecycleMocks()
  })

  it('refreshes no tree while the chat store has no Session, then the one it names', () => {
    lifecycleMocks.activeSessionId = null
    const { rerender } = renderHook(() => useWorkspaceLifecycle())

    expect(lifecycleMocks.refreshSessionTree).not.toHaveBeenCalled()

    lifecycleMocks.activeSessionId = 'session-routed'
    rerender()

    expect(lifecycleMocks.refreshSessionTree).toHaveBeenCalledOnce()
    expect(lifecycleMocks.refreshSessionTree).toHaveBeenCalledWith(SessionId('session-routed'))
  })
})
