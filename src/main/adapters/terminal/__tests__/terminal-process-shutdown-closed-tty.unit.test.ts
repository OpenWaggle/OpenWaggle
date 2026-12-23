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
  makeRetainedProcess,
  missingProcessError,
  ROOT_PID,
  row,
  setupTerminalProcessShutdownTest,
  shutdownDetachedTerminal,
  shutdownLiveTerminal,
  TERMINAL_FORCE_SHUTDOWN_MS,
  TERMINAL_GRACEFUL_SHUTDOWN_MS,
  table,
  teardownTerminalProcessShutdownTest,
} from './terminal-process-shutdown-test-harness'

const probes = getTerminalProcessShutdownProbes()
const CLOSED_TTY = 'openwaggle-definitely-closed-test-tty'
/** A tty whose device node is always there, so shutdown never sees it closed. */
const OPEN_TTY = 'null'
const EVERY_DEADLINE_MS = TERMINAL_GRACEFUL_SHUTDOWN_MS + TERMINAL_FORCE_SHUTDOWN_MS

/** A terminal on `tty` (gone by default); its shell exits once shutdown closes the descriptor. */
function closedTtyTerminal(
  processPids: readonly number[],
  processIdentities: ReturnType<typeof identities>,
  tty = CLOSED_TTY,
) {
  const fake = makeLiveProcess()
  const record = makeRecord(fake.live)
  record.activity = {
    processName: null,
    processNames: [],
    ports: [],
    processPids: [...processPids],
    processIdentities,
    tty,
    processReliable: true,
    reliable: true,
  }
  fake.kill.mockImplementation((signal) => {
    if (signal === 'SIGHUP') record.termination?.notifyExit(0)
  })
  return { live: fake.live, record }
}

/** The two callers of the shutdown pipeline: a live terminal, and a PTY retained after exit. */
const CALLERS = [
  { caller: 'shutdownLiveTerminal' },
  { caller: 'shutdownDetachedTerminal' },
] as const

/** Shuts a terminal down through `caller`; resolves true when it confirmed the exit. */
function shutDownThrough(
  caller: (typeof CALLERS)[number]['caller'],
  processPids: readonly number[],
  processIdentities: ReturnType<typeof identities>,
  tty = CLOSED_TTY,
) {
  const { live, record } = closedTtyTerminal(processPids, processIdentities, tty)
  if (caller === 'shutdownLiveTerminal') return shutdownLiveTerminal(record, vi.fn())
  // A retained PTY has no activity record: shutdown reads the tty from the process itself.
  live.tty = tty
  return shutdownDetachedTerminal(makeRetainedProcess(live, processPids, processIdentities))
}

/** The first table read sees the shell on the tty, then the clock jumps `stalledMs`. */
function firstTableThenStall(stalledMs: number) {
  return async () => {
    vi.setSystemTime(Date.now() + stalledMs)
    return table({ ...row(ROOT_PID, 1, 'zsh'), tty: CLOSED_TTY })
  }
}

/** Only the pids in `alive` answer `kill(pid, 0)`; every other signal is accepted. */
function killFinding(...alive: readonly number[]) {
  return vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (signal === 0 && !alive.includes(pid)) throw missingProcessError()
    return true
  })
}

/**
 * The first table read moves the clock past the graceful deadline, spending its snapshot budget;
 * the forced pass's read moves it past every deadline and finds no table.
 */
function stallPastGracefulThenEveryDeadline() {
  probes.readProcessTable
    .mockImplementationOnce(firstTableThenStall(TERMINAL_GRACEFUL_SHUTDOWN_MS))
    .mockImplementation(async () => {
      vi.setSystemTime(Date.now() + TERMINAL_FORCE_SHUTDOWN_MS)
      return null
    })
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
    { stall: 'a stall past every shutdown deadline', stalledMs: EVERY_DEADLINE_MS },
  ])(
    'confirms a closed tty from exact pid absence without a second table process, after $stall',
    async ({ stalledMs }) => {
      const { record } = closedTtyTerminal([ROOT_PID], identities(ROOT_PID))
      killFinding()
      probes.readProcessTable
        .mockImplementationOnce(firstTableThenStall(stalledMs))
        .mockResolvedValue(new Map())

      await expect(shutdownLiveTerminal(record, vi.fn())).resolves.toBe(true)

      expect(probes.readProcessTable).toHaveBeenCalledOnce()
      expect(record.live).toBeNull()
    },
  )

  it('confirms it through the detached caller after a stall past every shutdown deadline', async () => {
    killFinding()
    probes.readProcessTable
      .mockImplementationOnce(firstTableThenStall(EVERY_DEADLINE_MS))
      .mockResolvedValue(new Map())

    await expect(
      shutDownThrough('shutdownDetachedTerminal', [ROOT_PID], identities(ROOT_PID)),
    ).resolves.toBe(true)

    expect(probes.readProcessTable).toHaveBeenCalledOnce()
  })

  it.each(CALLERS)(
    'confirms it through $caller after a spent budget when a known pid now belongs to another process',
    async ({ caller }) => {
      probes.readTerminalKernelProcessInfo.mockImplementation((pid) =>
        pid === EARLY_CHILD_PID
          ? { status: 'found', info: { ...row(EARLY_CHILD_PID, 1, 'other'), startedAt: 'later' } }
          : { status: 'unavailable' },
      )
      killFinding(EARLY_CHILD_PID)
      probes.readProcessTable
        .mockImplementationOnce(firstTableThenStall(EVERY_DEADLINE_MS))
        .mockResolvedValue(new Map())

      await expect(
        shutDownThrough(caller, [ROOT_PID, EARLY_CHILD_PID], identities(ROOT_PID, EARLY_CHILD_PID)),
      ).resolves.toBe(true)

      expect(probes.signalTerminalProcessIdentity).not.toHaveBeenCalled()
    },
  )

  it.each(CALLERS)(
    'leaves the absence proof off through $caller after a spent budget while the tty is open',
    async ({ caller }) => {
      killFinding()
      probes.readProcessTable
        .mockImplementationOnce(firstTableThenStall(EVERY_DEADLINE_MS))
        .mockResolvedValue(new Map())

      await expect(
        shutDownThrough(caller, [ROOT_PID], identities(ROOT_PID), OPEN_TTY),
      ).resolves.toBe(false)

      expect(probes.readProcessTable).toHaveBeenCalledOnce()
    },
  )

  // The stall spends the graceful pass's snapshot budget, so its confirmation can only come from
  // the absence proof, and leaves the forced pass time to act. A process the proof finds alive
  // keeps the exit unconfirmed.
  it('keeps a closed tty unconfirmed after a spent budget while a child with an unchanged identity lives, and kills it', async () => {
    const { live, record } = closedTtyTerminal(
      [ROOT_PID, EARLY_CHILD_PID],
      identities(ROOT_PID, EARLY_CHILD_PID),
    )
    probes.readTerminalKernelProcessInfo.mockImplementation((pid) =>
      pid === EARLY_CHILD_PID
        ? { status: 'found', info: row(EARLY_CHILD_PID, ROOT_PID, 'worker') }
        : { status: 'absent' },
    )
    killFinding(EARLY_CHILD_PID)
    stallPastGracefulThenEveryDeadline()

    await expect(shutdownLiveTerminal(record, vi.fn())).resolves.toBe(false)

    // The forced pass escalates on the validated tree as it did before the proof ran here.
    expect(probes.signalTerminalProcessIdentity).toHaveBeenCalledWith(
      { pid: EARLY_CHILD_PID, startedAt: `start-${String(EARLY_CHILD_PID)}` },
      'SIGKILL',
    )
    expect(record.live).toBe(live)
  })

  it.each([
    { answer: 'finds it', eperm: false },
    { answer: 'answers with EPERM', eperm: true },
  ])(
    'keeps a closed tty unconfirmed after a spent budget while kill(pid, 0) $answer for a pid with no cached identity',
    async ({ eperm }) => {
      const { live, record } = closedTtyTerminal([ROOT_PID, LATE_CHILD_PID], identities(ROOT_PID))
      const processKill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
        if (signal !== 0) return true
        if (pid !== LATE_CHILD_PID) throw missingProcessError()
        if (eperm) throw epermError()
        return true
      })
      stallPastGracefulThenEveryDeadline()

      await expect(shutdownLiveTerminal(record, vi.fn())).resolves.toBe(false)

      // With no identity to check, the pid is never signalled: it only keeps the exit unconfirmed.
      expect(probes.signalTerminalProcessIdentity).not.toHaveBeenCalled()
      expect(processKill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([])
      expect(record.live).toBe(live)
    },
  )
})
