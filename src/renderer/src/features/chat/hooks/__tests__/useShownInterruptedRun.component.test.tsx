import { SessionBranchId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionInterruptedRun, SessionWorkspace } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useHostLostRunStore, useSessionStore } from '@/features/sessions/state'
import { useLatestRunLostWithHost, useShownInterruptedRun } from '../useShownInterruptedRun'

const SESSION_ID = SessionId('session-lost')
const BRANCH_ID = SessionBranchId('branch-main')
const MODEL = SupportedModelId('openai/gpt-5.5')
const LOST_AT = 5_000

function workspace(interruptedRun?: SessionInterruptedRun) {
  return fromPartial<SessionWorkspace>({
    activeBranchId: BRANCH_ID,
    tree: {
      session: { id: SESSION_ID },
      branches: [{ id: BRANCH_ID, ...(interruptedRun ? { interruptedRun } : {}) }],
    },
  })
}

function hostRecord(interruptedAt: number) {
  const run: SessionInterruptedRun = {
    runId: 'run-1',
    sessionId: SESSION_ID,
    branchId: BRANCH_ID,
    runMode: 'classic',
    model: MODEL,
    interruptedAt,
  }
  return run
}

// QA round 6 of #599: a killed Host's Session kept saying "Working · Thinking for 2m".
describe('the interrupted Run a transcript shows', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [] })
    useHostLostRunStore.setState({
      runs: new Map([[SESSION_ID, { runId: 'run-1', lostAt: LOST_AT }]]),
      watchedSince: new Map(),
    })
  })

  it("is the window's own record of a Run it lost with the Host", () => {
    const { result } = renderHook(() => useShownInterruptedRun(SESSION_ID, workspace(), MODEL))

    expect(result.current).toMatchObject({
      runId: 'run-1',
      interruptedAt: LOST_AT,
      hostStopped: true,
      windowRecord: true,
    })
  })

  /*
   * QA of #663 (Q5): once the next Host recorded the Run, the card said "OpenWaggle closed before
   * this standard run finished" though the app had stayed open and only the Session Host stopped.
   */
  it("is the Host's own record once the Host that starts next records the Run, still worded for the Host stopping", () => {
    const { result, rerender } = renderHook(
      ({ shown }) => useShownInterruptedRun(SESSION_ID, shown, MODEL),
      { initialProps: { shown: workspace() } },
    )

    act(() => rerender({ shown: workspace(hostRecord(LOST_AT + 1)) }))

    expect(result.current).toEqual({ ...hostRecord(LOST_AT + 1), hostStopped: true })
  })

  /*
   * Review of #663 (Q5): a window that noticed the dead Host only once the next Host was up had no
   * lost Run of its own, and the Host's record said "OpenWaggle closed" though the app stayed open.
   * Watching the Session's Run before the Host's record came is what says the app was open.
   */
  it.each([
    ['never watched the Session run', undefined, false],
    ['watched its Run only after the Host recorded the interruption', LOST_AT + 2, false],
    ['watched its Run before the Host stopped, and noticed late', LOST_AT - 1_000, true],
  ])(
    "is the Host's record, worded for the Session Host stopping only when the window %s",
    (_label, watchedAt, hostStopped) => {
      useHostLostRunStore.setState({
        runs: new Map(),
        watchedSince: new Map(watchedAt === undefined ? [] : [[SESSION_ID, watchedAt]]),
      })

      const { result } = renderHook(() =>
        useShownInterruptedRun(SESSION_ID, workspace(hostRecord(LOST_AT + 1)), MODEL),
      )

      expect(result.current).toEqual({
        ...hostRecord(LOST_AT + 1),
        ...(hostStopped ? { hostStopped: true } : {}),
      })
    },
  )

  it('is nothing once the Host says the Run ended some other way', () => {
    useSessionStore.setState({
      sessions: [
        fromPartial({ id: SESSION_ID, latestRun: { status: 'completed', updatedAt: LOST_AT + 1 } }),
      ],
    })

    const { result } = renderHook(() => useShownInterruptedRun(SESSION_ID, workspace(), MODEL))

    expect(result.current).toBeUndefined()
  })
})

// QA of #663 (Q5): a dismissed card took the turn's "Interrupted" with it.
describe("whether the Session's latest Run was lost with its Host", () => {
  it.each([
    ['interrupted-by-host-loss', true],
    ['interrupted', false],
    ['completed', false],
  ] as const)('is %s → %s, whether or not its card shows', (status, lost) => {
    useSessionStore.setState({
      sessions: [fromPartial({ id: SESSION_ID, latestRun: { status, updatedAt: 1 } })],
    })

    const { result } = renderHook(() => useLatestRunLostWithHost(SESSION_ID))

    expect(result.current).toBe(lost)
  })
})
