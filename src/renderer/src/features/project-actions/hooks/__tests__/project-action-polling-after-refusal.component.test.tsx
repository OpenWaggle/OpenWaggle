import { SessionId } from '@shared/types/brand'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import { fromPartial } from '@total-typescript/shoehorn'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStatusStore } from '@/features/sessions/state'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({ manage: vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({ api: { manageProjectActions: mocks.manage } }))

import { useActionRuns } from '../useNativeActions'
import { useWorkspacePreparation } from '../useWorkspacePreparation'

const SESSION = 'session-1'
const scope = { projectPath: '/repo', sessionId: SESSION }
const SECOND_MS = 1_000

/** A refusal waiting cannot heal, and one it can (the Host stopping). */
const refusals = [
  "Error invoking remote method 'project-actions:manage': LocalSessionClientProtocolError: This Session has no active Workspace.",
  "Error invoking remote method 'project-actions:manage': LocalSessionClientProtocolError: The Session Host is stopping and is no longer accepting new work; try again once it has stopped.",
]

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

function setAgentWorking(working: boolean) {
  useSessionStatusStore.setState({
    statuses: new Map(working ? [[SessionId(SESSION), 'working' as const]] : []),
  })
}

/*
 * Review of the read backoff (residual): a refusal waiting cannot heal stopped the 1 s poll of an
 * active action run or Workspace setup, and of a working agent's runs, until focus or a resync.
 */
describe('Project Actions polling after a refused read', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    mocks.manage.mockReset()
    setAgentWorking(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setAgentWorking(false)
  })

  it.each(refusals)('keeps polling an active action run each second (%s)', async (refusal) => {
    mocks.manage.mockResolvedValueOnce({ type: 'runs', runs: [{ id: 'run', status: 'running' }] })
    mocks.manage.mockRejectedValue(new Error(refusal))
    renderHookWithQueryClient(() => useActionRuns(scope))
    await advance(SECOND_MS + 10)
    expect(mocks.manage).toHaveBeenCalledTimes(2)

    await advance(5 * SECOND_MS)

    expect(mocks.manage).toHaveBeenCalledTimes(7)
  })

  it.each(refusals)('keeps polling a running Workspace setup each second (%s)', async (refusal) => {
    const running = fromPartial<WorkspacePreparation>({
      setup: fromPartial({ status: 'running' }),
      cleanup: fromPartial({ status: 'idle' }),
    })
    mocks.manage.mockResolvedValueOnce({ type: 'preparation', preparation: running })
    mocks.manage.mockRejectedValue(new Error(refusal))
    renderHookWithQueryClient(() => useWorkspacePreparation(scope))
    await advance(SECOND_MS + 10)
    expect(mocks.manage).toHaveBeenCalledTimes(2)

    await advance(5 * SECOND_MS)

    expect(mocks.manage).toHaveBeenCalledTimes(7)
  })

  it.each(refusals)('keeps polling while the agent works (%s)', async (refusal) => {
    setAgentWorking(true)
    mocks.manage.mockRejectedValue(new Error(refusal))
    renderHookWithQueryClient(() => useActionRuns(scope))
    await advance(10)
    expect(mocks.manage).toHaveBeenCalledTimes(1)

    await advance(9 * SECOND_MS)

    expect(mocks.manage).toHaveBeenCalledTimes(4)
  })

  it('stops reading a refused idle Session on a timer', async () => {
    mocks.manage.mockRejectedValue(new Error(refusals[0]))
    renderHookWithQueryClient(() => useActionRuns(scope))

    await advance(60 * SECOND_MS)

    expect(mocks.manage).toHaveBeenCalledTimes(1)
  })
})
