import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GIT_OUTPUT_AFTER_EXIT_MS, superviseGitChild } from '../git-process-tree'
import {
  installFakeChildProcesses,
  type FakeChildAnswer,
} from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'

/** Each `ps` run waiting for its table. */
const psCalls: ((out: string) => void)[] = []

const GIT_PID = 4_100
const HOOK_PID = 4_101
const HOOK_CHILD_PID = 4_102
const STARTED = 'Tue Dec  8 16:40:42 2026'
/** `ps -A -o pid= -o ppid= -o lstart=` with Git, its hook and the hook's child. */
const PS_TABLE = [
  `    1     0 ${STARTED}`,
  ` ${String(GIT_PID)}     1 ${STARTED}`,
  ` ${String(HOOK_PID)}  ${String(GIT_PID)} ${STARTED}`,
  ` ${String(HOOK_CHILD_PID)}  ${String(HOOK_PID)} ${STARTED}`,
].join('\n')
const LIMIT_MS = 10

const signals: { readonly pid: number; readonly signal: string | number | undefined }[] = []
const alive = new Set<number>()

function fakeChild() {
  let exitListener: (() => void) | null = null
  const child = {
    pid: GIT_PID,
    onExit: (listener: () => void) => {
      exitListener = listener
    },
    destroyOutput: vi.fn(),
    kill: vi.fn(() => true),
  }
  const exit = () => {
    alive.delete(GIT_PID)
    exitListener?.()
  }
  return { child, exit }
}

function answerPs(out = PS_TABLE) {
  const answer = psCalls.shift()
  if (!answer) throw new Error('No ps call is waiting.')
  answer(out)
}

beforeEach(() => {
  vi.useFakeTimers()
  psCalls.length = 0
  installFakeChildProcesses(
    () => new Promise<FakeChildAnswer>((resolve) => psCalls.push((stdout) => resolve({ stdout }))),
  )
  signals.length = 0
  alive.clear()
  for (const pid of [GIT_PID, HOOK_PID, HOOK_CHILD_PID]) alive.add(pid)
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (signal === 0) {
      if (!alive.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
      return true
    }
    signals.push({ pid, signal })
    alive.delete(pid)
    return true
  })
})

afterEach(() => {
  restoreNodePlatformServices()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/*
 * Once Node has seen Git exit, its pid may already name another process of the same user, and the
 * pids `ps` listed below it may too. A stop must then signal nothing (ADR 0079).
 */
describe.skipIf(process.platform === 'win32')('superviseGitChild', () => {
  it('signals nothing when the limit passes after Git exited, and frees the output a second later', async () => {
    const { child, exit } = fakeChild()
    const supervision = superviseGitChild(child, { timeoutMs: LIMIT_MS, signal: undefined })
    exit()

    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    await supervision.gone()
    expect(psCalls).toHaveLength(0)
    expect(signals).toEqual([])
    expect(supervision.stoppedBy()).toBeNull()

    expect(child.destroyOutput).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(GIT_OUTPUT_AFTER_EXIT_MS)
    expect(child.destroyOutput).toHaveBeenCalledOnce()
    supervision.dispose()
  })

  it('sets no output timer for a Git that exits after the call was disposed', async () => {
    const { child, exit } = fakeChild()
    const supervision = superviseGitChild(child, { timeoutMs: undefined, signal: undefined })
    supervision.dispose()
    exit()

    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(GIT_OUTPUT_AFTER_EXIT_MS)
    expect(child.destroyOutput).not.toHaveBeenCalled()
  })

  it('signals nothing when Git exits while the process table is read', async () => {
    const { child, exit } = fakeChild()
    const supervision = superviseGitChild(child, { timeoutMs: LIMIT_MS, signal: undefined })

    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    exit()
    answerPs()
    await supervision.gone()

    expect(signals).toEqual([])
    expect(supervision.stoppedBy()).toBeNull()
    supervision.dispose()
  })

  // A process signalled after its child sees the child die first and may go on: Git writes a file
  // unfiltered when a filter that is not required dies, and then exits 0.
  it('stops a running Git, then its tree from the top down, then frees its output', async () => {
    const { child, exit } = fakeChild()
    const supervision = superviseGitChild(child, { timeoutMs: LIMIT_MS, signal: undefined })

    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    answerPs()
    await vi.advanceTimersByTimeAsync(0)
    expect(signals).toEqual([
      { pid: GIT_PID, signal: 'SIGTERM' },
      { pid: HOOK_PID, signal: 'SIGTERM' },
      { pid: HOOK_CHILD_PID, signal: 'SIGTERM' },
    ])
    expect(child.destroyOutput).toHaveBeenCalledOnce()
    exit()
    await vi.advanceTimersByTimeAsync(100)
    await supervision.gone()

    expect(supervision.stoppedBy()).toBe('timeout')
    expect(signals.map((sent) => sent.signal)).not.toContain('SIGKILL')
    supervision.dispose()
  })

  it('kills a survivor only while ps lists the same process, never Git once it exited', async () => {
    const { child, exit } = fakeChild()
    const supervision = superviseGitChild(child, { timeoutMs: LIMIT_MS, signal: undefined })
    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    answerPs()
    await vi.advanceTimersByTimeAsync(0)
    exit()
    // The hook ignored SIGTERM; its child's pid now names a later process.
    alive.add(HOOK_PID)
    alive.add(HOOK_CHILD_PID)
    signals.length = 0

    await vi.advanceTimersByTimeAsync(2_000)
    answerPs(
      [
        ` ${String(HOOK_PID)}     1 ${STARTED}`,
        ` ${String(HOOK_CHILD_PID)}     1 Tue Dec  8 16:41:00 2026`,
      ].join('\n'),
    )
    alive.delete(HOOK_PID)
    await vi.advanceTimersByTimeAsync(1_000)
    await supervision.gone()

    expect(signals).toEqual([{ pid: HOOK_PID, signal: 'SIGKILL' }])
    supervision.dispose()
  })
})
