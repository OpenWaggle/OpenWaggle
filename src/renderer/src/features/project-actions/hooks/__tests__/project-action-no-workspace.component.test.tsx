import type { ActionRun } from '@shared/types/action-runs'
import { waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({ manage: vi.fn() }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    manageProjectActions: mocks.manage,
  }),
}))

import { restartActionRun } from '../../lib/action-run-operations'
import { useActionDiscovery, useActionRuns, useNativeActions } from '../useNativeActions'
import { useProjectActions } from '../useProjectActions'
import { useWorkspacePreparation } from '../useWorkspacePreparation'

const scope = { projectPath: '/repo', sessionId: 'deleted-session' }
const MESSAGE = 'This Session has no active Workspace.'

function useCatalogError() {
  return useNativeActions(scope).error
}
function useDiscoveryError() {
  return useActionDiscovery(scope).error
}
function useRunsError() {
  return useActionRuns(scope).error
}
function usePreparationError() {
  return useWorkspacePreparation(scope).error
}
function useShortcutActionsError() {
  return useProjectActions('/repo', scope).error
}

/*
 * QA round 21 (D21-3): the Host answers these reads for a Session that has no Workspace instead
 * of refusing them, and each read shows that answer's sentence as its error.
 */
describe('Project Actions reads for a Session that has no Workspace', () => {
  beforeEach(() => {
    mocks.manage.mockReset()
    mocks.manage.mockResolvedValue({ type: 'no-workspace', message: MESSAGE })
  })

  it.each([
    ['catalog', useCatalogError],
    ['discovery', useDiscoveryError],
    ['runs', useRunsError],
    ['preparation', usePreparationError],
    ['shortcut actions', useShortcutActionsError],
  ] as const)('shows the Host sentence as the %s error', async (_name, useReadError) => {
    const { result } = renderHookWithQueryClient(useReadError)

    await waitFor(() => expect(result.current?.message).toBe(MESSAGE))
  })

  // A restart reads the catalog first, for the action as it is defined now.
  it('refuses a restart with the Host sentence', async () => {
    const run = fromPartial<ActionRun>({ id: 'run', action: { id: 'build' } })

    await expect(restartActionRun(scope, run)).rejects.toThrow(MESSAGE)

    expect(mocks.manage).toHaveBeenCalledOnce()
  })
})
