import type { ActionRun } from '@shared/types/action-runs'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_ACTION } from '../../components/__tests__/native-action-fixtures'

const mocks = vi.hoisted(() => ({
  manage: vi.fn(),
  resync: new Set<() => void>(),
}))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    manageProjectActions: mocks.manage,
    onSessionHostResyncRequired: (listener: () => void) => {
      mocks.resync.add(listener)
      return () => mocks.resync.delete(listener)
    },
  },
}))

import { useActionOutput } from '../useActionOutput'

const scope = { projectPath: '/repo', sessionId: 'session' }
const run: ActionRun = {
  id: 'running',
  requestId: 'start',
  workspaceId: 'workspace',
  projectPath: '/repo',
  workspacePath: '/repo',
  action: TEST_ACTION,
  invocation: { type: 'command', command: 'pnpm dev', cwd: '/repo' },
  status: 'running',
  startedAt: 1,
  finishedAt: null,
  exitCode: null,
  error: null,
  previewUrl: null,
  ready: false,
  outputBytes: 0,
}
const page = {
  type: 'output',
  output: { run, output: '', startOffset: 0, endOffset: 0, truncated: false, hasMore: false },
}
/** What the window receives while its Host is frozen (QA round 6, F4). */
const FROZEN = new Error(
  "Error invoking remote method 'project-actions:manage': LocalSessionClientTimeoutError: Timed out waiting for the Local Session Host.",
)

/** Answers the reads in order (an `Error` is a refusal; the last repeats); records each read's ms. */
function answerReads(answers: readonly unknown[]) {
  const start = Date.now()
  const at: number[] = []
  mocks.manage.mockImplementation(async () => {
    const answer = answers[Math.min(at.length, answers.length - 1)]
    at.push(Date.now() - start)
    if (answer instanceof Error) throw answer
    return answer
  })
  return at
}

async function advance(milliseconds: number) {
  await act(() => vi.advanceTimersByTimeAsync(milliseconds))
}

/*
 * QA round 6 (F4): with the Host frozen, the Action output view read again 0.75 s after each
 * failure, with no backoff, and showed "Error invoking remote method … LocalSessionClientTimeoutError".
 */
describe('Action output poll after a failed read', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    mocks.manage.mockReset()
    mocks.resync.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('backs off 5, 10, 20, 40, then 60 s and says plainly what failed', async () => {
    const at = answerReads([page, FROZEN])
    const { result, unmount } = renderHook(() => useActionOutput(scope, run.id))

    await advance(200_000)

    expect(at).toEqual([0, 750, 5_750, 15_750, 35_750, 75_750, 135_750, 195_750])
    expect(result.current.error).toBe('Timed out waiting for the Local Session Host.')
    unmount()
  })

  it('returns to its 0.75 s poll after one successful read', async () => {
    const at = answerReads([page, FROZEN, FROZEN, page, page, FROZEN, page])
    const { result, unmount } = renderHook(() => useActionOutput(scope, run.id))

    await advance(30_000)

    // A failure after the output came back waits 5 s again, not the 20 s it had reached.
    expect(at.slice(0, 8)).toEqual([0, 750, 5_750, 15_750, 16_500, 17_250, 22_250, 23_000])
    expect(result.current.error).toBeNull()
    unmount()
  })

  /*
   * Review of the backoff (P3b): the view has only its own timer, so after a long outage it kept
   * the error for up to 60 s after the Host was back, where it used to recover in 0.75 s.
   */
  it('reads at once when the Host asks for a resync, and polls at 0.75 s again', async () => {
    answerReads([page, FROZEN])
    const { result, unmount } = renderHook(() => useActionOutput(scope, run.id))
    await advance(200_000)
    expect(result.current.error).not.toBeNull()
    const reads = mocks.manage.mock.calls.length

    mocks.manage.mockResolvedValue(page)
    act(() => {
      for (const listener of mocks.resync) listener()
    })
    await advance(0)

    expect(mocks.manage).toHaveBeenCalledTimes(reads + 1)
    expect(result.current.error).toBeNull()
    await advance(750)
    expect(mocks.manage).toHaveBeenCalledTimes(reads + 2)
    unmount()
    expect(mocks.resync.size).toBe(0)
  })

  it('reads at once after a read that was in flight when the resync came', async () => {
    const pending = Promise.withResolvers<never>()
    mocks.manage.mockResolvedValueOnce(page).mockReturnValueOnce(pending.promise)
    const { unmount } = renderHook(() => useActionOutput(scope, run.id))
    await advance(750)
    expect(mocks.manage).toHaveBeenCalledTimes(2)

    mocks.manage.mockResolvedValue(page)
    act(() => {
      for (const listener of mocks.resync) listener()
    })
    expect(mocks.manage).toHaveBeenCalledTimes(2)
    pending.reject(FROZEN)
    await advance(0)

    // Not the 5 s a failed read waits: the Host said it is back.
    expect(mocks.manage).toHaveBeenCalledTimes(3)
    unmount()
  })
})
