/**
 * Shutdown of a terminal whose tty is gone, when a busy machine stalls it past its deadlines. The
 * clock stands still unless a case moves it, so a deadline passes only where the case says so: a
 * stall after the first process-table read, as under load.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EARLY_CHILD_PID,
  getTerminalProcessShutdownProbes,
  identities,
  LATE_CHILD_PID,
  makeLiveProcess,
  makeRecord,
  missingProcessError,
  ROOT_PID,
  row,
  setupTerminalProcessShutdownTest,
  shutdownLiveTerminal,
  TERMINAL_FORCE_SHUTDOWN_MS,
  TERMINAL_GRACEFUL_SHUTDOWN_MS,
  table,
  teardownTerminalProcessShutdownTest,
} from './terminal-process-shutdown-test-harness'

const probes = getTerminalProcessShutdownProbes()
const CLOSED_TTY = 'openwaggle-definitely-closed-test-tty'

/** A terminal whose tty is gone; its shell exits when shutdown closes the descriptor. */
function closedTtyTerminal(
  processPids: readonly number[],
  processIdentities: ReturnType<typeof identities>,
) {
  const fake = makeLiveProcess()
  const record = makeRecord(fake.live)
  record.activity = {
    processName: null,
    processNames: [],
    ports: [],
    processPids: [...processPids],
    processIdentities,
    tty: CLOSED_TTY,
    processReliable: true,
    reliable: true,
  }
  fake.kill.mockImplementation((signal) => {
    if (signal === 'SIGHUP') record.termination?.notifyExit(0)
  })
  return { live: fake.live, record }
}

/** The first table read sees the shell on the tty, then the clock jumps `stalledMs`. */
function firstTableThenStall(stalledMs: number) {
  return async () => {
    vi.setSystemTime(Date.now() + stalledMs)
    return table({ ...row(ROOT_PID, 1, 'zsh'), tty: CLOSED_TTY })
  }
}

function epermError() {
  return Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
}

describe('terminal shutdown of a closed tty under load', () => {
  beforeEach(() => {
    setupTerminalProcessShutdownTest()
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(teardownTerminalProcessShutdownTest)

  it.each([
    { stall: 'no stall', stalledMs: 0 },
    {
      stall: 'a stall past every shutdown deadline',
      stalledMs: TERMINAL_GRACEFUL_SHUTDOWN_MS + TERMINAL_FORCE_SHUTDOWN_MS,
    },
  ])(
    'confirms a closed tty from exact pid absence without a second table process, after $stall',
    async ({ stalledMs }) => {
      const { record } = closedTtyTerminal([ROOT_PID], identities(ROOT_PID))
      vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
        if (pid === ROOT_PID && signal === 0) throw missingProcessError()
        return true
      })
      probes.readProcessTable
        .mockImplementationOnce(firstTableThenStall(stalledMs))
        .mockResolvedValue(new Map())

      await expect(shutdownLiveTerminal(record, vi.fn())).resolves.toBe(true)

      expect(probes.readProcessTable).toHaveBeenCalledOnce()
      expect(record.live).toBeNull()
    },
  )

  // The stall spends the graceful pass's snapshot budget, so its confirmation can only come from
  // the absence proof, and leaves the forced pass time to act. A process the proof finds alive
  // keeps the exit unconfirmed and the forced pass kills the validated tree.
  it.each([
    { alive: 'a child with an unchanged identity', uncachedPids: [], uncachedAnswer: 'none' },
    {
      alive: 'a pid with no cached identity that kill(pid, 0) finds',
      uncachedPids: [LATE_CHILD_PID],
      uncachedAnswer: 'alive',
    },
    {
      alive: 'a pid with no cached identity that kill(pid, 0) answers with EPERM',
      uncachedPids: [LATE_CHILD_PID],
      uncachedAnswer: 'EPERM',
    },
  ] as const)(
    'keeps a closed tty unconfirmed after a spent budget while $alive lives',
    async ({ uncachedPids, uncachedAnswer }) => {
      const { live, record } = closedTtyTerminal(
        [ROOT_PID, EARLY_CHILD_PID, ...uncachedPids],
        identities(ROOT_PID, EARLY_CHILD_PID),
      )
      const childIdentityUnchanged = uncachedAnswer === 'none'
      probes.readTerminalKernelProcessInfo.mockImplementation((pid) =>
        pid === EARLY_CHILD_PID && childIdentityUnchanged
          ? { status: 'found', info: row(EARLY_CHILD_PID, ROOT_PID, 'worker') }
          : { status: 'absent' },
      )
      vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
        if (signal !== 0) return true
        if (pid !== LATE_CHILD_PID) throw missingProcessError()
        if (uncachedAnswer === 'EPERM') throw epermError()
        return true
      })
      probes.readProcessTable
        .mockImplementationOnce(firstTableThenStall(TERMINAL_GRACEFUL_SHUTDOWN_MS))
        .mockImplementation(async () => {
          // The forced pass's table read stalls past every deadline and finds no table.
          vi.setSystemTime(Date.now() + TERMINAL_FORCE_SHUTDOWN_MS)
          return null
        })

      await expect(shutdownLiveTerminal(record, vi.fn())).resolves.toBe(false)

      expect(probes.signalTerminalProcessIdentity).toHaveBeenCalledWith(
        { pid: EARLY_CHILD_PID, startedAt: `start-${String(EARLY_CHILD_PID)}` },
        'SIGKILL',
      )
      expect(record.live).toBe(live)
    },
  )
})
