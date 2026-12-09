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
const WATCH_MS = 200 * SECOND_MS

/** A refusal waiting cannot heal, and one it can (the Host stopping). */
const refusals = [
  "Error invoking remote method 'project-actions:manage': LocalSessionClientProtocolError: This Session has no active Workspace.",
  "Error invoking remote method 'project-actions:manage': LocalSessionClientProtocolError: The Session Host is stopping and is no longer accepting new work; try again once it has stopped.",
]

const runningRuns = { type: 'runs', runs: [{ id: 'run', status: 'running' }] }
const runningSetup = {
  type: 'preparation',
  preparation: fromPartial<WorkspacePreparation>({
    setup: fromPartial({ status: 'running' }),
    cleanup: fromPartial({ status: 'idle' }),
  }),
}
const idleSetup = {
  type: 'preparation',
  preparation: fromPartial<WorkspacePreparation>({
    setup: fromPartial({ status: 'idle' }),
    cleanup: fromPartial({ status: 'idle' }),
  }),
}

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

/**
 * Answers the reads in order (an `Error` is a refusal; the last answer repeats) and records the
 * second each read was made at.
 */
function answerReads(answers: readonly unknown[]) {
  const start = Date.now()
  const seconds: number[] = []
  mocks.manage.mockImplementation(async () => {
    const answer = answers[Math.min(seconds.length, answers.length - 1)]
    seconds.push(Math.round((Date.now() - start) / SECOND_MS))
    if (answer instanceof Error) throw answer
    return answer
  })
  return seconds
}

function useScopeRuns() {
  return useActionRuns(scope)
}

function useScopePreparation() {
  return useWorkspacePreparation(scope)
}

const hooks: Record<'runs' | 'preparation', () => unknown> = {
  runs: useScopeRuns,
  preparation: useScopePreparation,
}

/*
 * Review of the read backoff: a query that polls (an active action run, a running Workspace setup,
 * a working agent) kept its 1 s or 3 s interval after a refusal, from the data of its last
 * successful read, so a lasting refusal was read again each second with no end. A failed read never
 * polls faster than the backoff: max(interval, 5, 10, 20, 40, then 60 s).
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

  it.each(refusals)(
    'backs off reading an active action run after a refusal (%s)',
    async (refusal) => {
      const seconds = answerReads([runningRuns, new Error(refusal)])
      renderHookWithQueryClient(hooks.runs)

      await advance(WATCH_MS)

      expect(seconds).toEqual([0, 1, 6, 16, 36, 76, 136, 196])
    },
  )

  it.each(refusals)(
    'backs off reading a running Workspace setup after a refusal (%s)',
    async (refusal) => {
      const seconds = answerReads([runningSetup, new Error(refusal)])
      renderHookWithQueryClient(hooks.preparation)

      await advance(WATCH_MS)

      expect(seconds).toEqual([0, 1, 6, 16, 36, 76, 136, 196])
    },
  )

  it.each(['runs', 'preparation'] as const)(
    'backs off reading %s while the agent works and the Host refuses',
    async (hook) => {
      for (const refusal of refusals) {
        mocks.manage.mockReset()
        setAgentWorking(true)
        const seconds = answerReads([new Error(refusal)])
        const { unmount } = renderHookWithQueryClient(hooks[hook])

        await advance(WATCH_MS)
        unmount()

        expect(seconds, refusal).toEqual([0, 5, 15, 35, 75, 135, 195])
      }
    },
  )

  it('returns to the 1 s poll of an active action run after one successful read', async () => {
    const refused = new Error(refusals[0])
    const seconds = answerReads([
      runningRuns,
      refused,
      refused,
      runningRuns,
      runningRuns,
      refused,
      runningRuns,
    ])
    renderHookWithQueryClient(hooks.runs)

    await advance(30 * SECOND_MS)

    // A failure after the run healed waits 5 s again, not the 20 s its earlier failures reached.
    expect(seconds.slice(0, 9)).toEqual([0, 1, 6, 16, 17, 18, 23, 24, 25])
  })

  it('returns to the 3 s poll of a working agent after one successful read', async () => {
    setAgentWorking(true)
    const refused = new Error(refusals[1])
    const seconds = answerReads([idleSetup, refused, refused, idleSetup])
    renderHookWithQueryClient(hooks.preparation)

    await advance(30 * SECOND_MS)

    expect(seconds).toEqual([0, 3, 8, 18, 21, 24, 27, 30])
  })

  it('stops reading a refused idle Session on a timer', async () => {
    const seconds = answerReads([new Error(refusals[0])])
    renderHookWithQueryClient(hooks.runs)

    await advance(WATCH_MS)

    expect(seconds).toEqual([0])
  })
})
