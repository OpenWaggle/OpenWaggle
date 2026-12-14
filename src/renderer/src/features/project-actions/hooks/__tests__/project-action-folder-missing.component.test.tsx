import { waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({ manage: vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({ api: { manageProjectActions: mocks.manage } }))

import { useActionDiscovery, useNativeActions } from '../useNativeActions'
import { useProjectActions } from '../useProjectActions'

const scope = { projectPath: '/repo', sessionId: 'session-1' }
const MESSAGE = "This Session's worktree folder no longer exists."

function useCatalogError() {
  return useNativeActions(scope).error
}
function useDiscoveryError() {
  return useActionDiscovery(scope).error
}
function useShortcutActionsError() {
  return useProjectActions('/repo', scope).error
}

/*
 * QA round 20: the Host answers a catalog or discovery read in a removed worktree instead of
 * refusing it, and each read shows that answer's sentence as its error.
 */
describe('Project Actions reads in a Session folder that is gone', () => {
  beforeEach(() => {
    mocks.manage.mockReset()
    mocks.manage.mockResolvedValue({ type: 'folder-missing', message: MESSAGE })
  })

  it.each([
    ['catalog', useCatalogError],
    ['discovery', useDiscoveryError],
    ['shortcut actions', useShortcutActionsError],
  ] as const)('shows the Host sentence as the %s error', async (_name, useReadError) => {
    const { result } = renderHookWithQueryClient(useReadError)

    await waitFor(() => expect(result.current?.message).toBe(MESSAGE))
  })
})
