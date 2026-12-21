import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { bindCommandProcess } from '../host-shell/command-process'

/** The command's process: a quit request is a `quit` event on `emitter`. */
const commandQuits: { emitter: EventEmitter | null; readonly exit: (code: number) => void } = {
  emitter: null,
  exit: vi.fn<(code: number) => void>(),
}
bindCommandProcess({
  ready: () => Promise.resolve(),
  exit: commandQuits.exit,
  onQuitRequest: (listener) => {
    const emitter = commandQuits.emitter
    const quit = () => listener({ preventDefault: () => undefined })
    emitter?.on('quit', quit)
    return () => void emitter?.off('quit', quit)
  },
  desktopAppRunning: () => Promise.resolve(false),
})

const { cancelUpdateOnInterrupt, formatHostUpdateStopReport, stopSessionHostForUpdate } =
  await import('../host-update-stop')
type HostUpdateStopDependencies = import('../host-update-stop').HostUpdateStopDependencies
type UpdateRunChoice = import('../host-update-stop').UpdateRunChoice

function dependencies(input: {
  readonly runCounts: readonly (number | null)[]
  readonly choice?: UpdateRunChoice
  readonly desktopOpen?: boolean | readonly boolean[]
  readonly handingOver?: boolean
}) {
  const counts = [...input.runCounts]
  const desktop = typeof input.desktopOpen === 'object' ? [...input.desktopOpen] : []
  const progress: string[] = []
  const value = {
    desktopAppRunning: vi.fn(() => {
      const open = input.desktopOpen ?? false
      return typeof open === 'boolean' ? open : (desktop.shift() ?? false)
    }),
    countActiveRuns: vi.fn(async () => {
      const count = counts.length > 1 ? (counts.shift() ?? null) : (counts[0] ?? null)
      return count === null ? null : { activeRuns: count, handingOver: input.handingOver ?? false }
    }),
    chooseRunHandling: vi.fn(async () => input.choice ?? 'when-idle'),
    release: vi.fn<HostUpdateStopDependencies['release']>(async () => 'stopped'),
    progress: (text: string) => {
      progress.push(text)
    },
    wait: vi.fn(async () => undefined),
  } satisfies HostUpdateStopDependencies
  return { value, progress }
}

describe('stopping the Session Host for an update from the CLI', () => {
  it('stops an idle Host without asking', async () => {
    const { value } = dependencies({ runCounts: [0] })

    await expect(stopSessionHostForUpdate(value)).resolves.toEqual({
      state: 'stopped',
      activeRuns: 0,
    })
    expect(value.chooseRunHandling).not.toHaveBeenCalled()
    expect(value.release).toHaveBeenCalledTimes(1)
  })

  it('does nothing when no Host is running, and never starts one', async () => {
    const { value } = dependencies({ runCounts: [null] })

    await expect(stopSessionHostForUpdate(value)).resolves.toMatchObject({ state: 'not-running' })
    expect(value.release).not.toHaveBeenCalled()
  })

  it('leaves the Host to the desktop app while it is open', async () => {
    const { value } = dependencies({ runCounts: [2], desktopOpen: true })

    await expect(stopSessionHostForUpdate(value)).resolves.toMatchObject({ state: 'desktop-open' })
    expect(value.countActiveRuns).not.toHaveBeenCalled()
    expect(value.release).not.toHaveBeenCalled()
  })

  it('waits for active Runs, including ones started meanwhile, then stops the Host', async () => {
    const { value, progress } = dependencies({ runCounts: [2, 2, 1, 0] })

    await expect(stopSessionHostForUpdate(value)).resolves.toEqual({
      state: 'stopped',
      activeRuns: 2,
    })
    expect(value.chooseRunHandling).toHaveBeenCalledWith(2)
    expect(progress).toEqual([
      'Waiting for 2 agent runs to finish…',
      'Waiting for 1 agent run to finish…',
    ])
    expect(value.release).toHaveBeenCalledTimes(1)
  })

  it('stops at once when asked, leaving the Host to interrupt Runs at its deadline', async () => {
    const { value } = dependencies({ runCounts: [1], choice: 'now' })

    await expect(stopSessionHostForUpdate(value)).resolves.toMatchObject({ state: 'stopped' })
    expect(value.wait).not.toHaveBeenCalled()
    expect(value.release).toHaveBeenCalledTimes(1)
  })

  it('cancels without touching the Host', async () => {
    const { value } = dependencies({ runCounts: [1], choice: 'cancel' })

    await expect(stopSessionHostForUpdate(value)).resolves.toEqual({
      state: 'cancelled',
      activeRuns: 1,
    })
    expect(value.release).not.toHaveBeenCalled()
  })

  it('reports a Host that exits while it waits for Runs', async () => {
    const { value } = dependencies({ runCounts: [1, null] })

    await expect(stopSessionHostForUpdate(value)).resolves.toMatchObject({ state: 'not-running' })
    expect(value.release).not.toHaveBeenCalled()
  })

  it('stops again once when another client restarted the Host meanwhile', async () => {
    const { value } = dependencies({ runCounts: [0] })
    value.release.mockResolvedValueOnce('replaced').mockResolvedValueOnce('stopped')

    await expect(stopSessionHostForUpdate(value)).resolves.toMatchObject({ state: 'stopped' })
    expect(value.release).toHaveBeenCalledTimes(2)
  })

  it('asks about the Runs of a Host started again before stopping it', async () => {
    const { value } = dependencies({ runCounts: [0, 2], choice: 'cancel' })
    value.release.mockResolvedValueOnce('replaced')

    await expect(stopSessionHostForUpdate(value)).resolves.toEqual({
      state: 'cancelled',
      activeRuns: 2,
    })
    expect(value.chooseRunHandling).toHaveBeenCalledWith(2)
    expect(value.release).toHaveBeenCalledOnce()
  })

  it('reports a Host that keeps being started again after the second stop', async () => {
    const { value } = dependencies({ runCounts: [0] })
    value.release.mockResolvedValue('replaced')

    await expect(stopSessionHostForUpdate(value)).resolves.toMatchObject({ state: 'replaced' })
    expect(value.release).toHaveBeenCalledTimes(2)
  })

  it('waits for an older Host that hands over, which cannot be told to stop its Runs', async () => {
    const { value } = dependencies({ runCounts: [1, null], handingOver: true })

    await expect(stopSessionHostForUpdate(value)).resolves.toMatchObject({ state: 'not-running' })
    expect(value.chooseRunHandling).not.toHaveBeenCalled()
  })

  it('leaves the Host alone when the app was opened while it waited for Runs', async () => {
    const { value } = dependencies({ runCounts: [1, 0], desktopOpen: [false, true] })

    await expect(stopSessionHostForUpdate(value)).resolves.toEqual({
      state: 'desktop-open',
      activeRuns: 1,
    })
    expect(value.release).not.toHaveBeenCalled()
  })

  // `--if-idle` is for Homebrew's uninstall, which cannot answer: reading the terminal from its
  // process group would suspend `brew` (ADR 0078).
  it.each([
    ['stops an idle Host', { runCounts: [0] }, { state: 'stopped', activeRuns: 0 }, 1],
    [
      'leaves a Host with active Runs running',
      { runCounts: [2] },
      { state: 'cancelled', activeRuns: 2 },
      0,
    ],
    [
      'leaves an older Host handing over running instead of waiting for it',
      { runCounts: [1, 0], handingOver: true },
      { state: 'cancelled', activeRuns: 1 },
      0,
    ],
    [
      'leaves the Host to the open desktop app',
      { runCounts: [0], desktopOpen: true },
      { state: 'desktop-open', activeRuns: 0 },
      0,
    ],
  ] as const)('with --if-idle, %s without asking', async (_name, input, report, releases) => {
    const { value } = dependencies(input)

    await expect(stopSessionHostForUpdate(value, { ifIdle: true })).resolves.toEqual(report)
    expect(value.chooseRunHandling).not.toHaveBeenCalled()
    expect(value.wait).not.toHaveBeenCalled()
    expect(value.release).toHaveBeenCalledTimes(releases)
  })

  it('with --if-idle, leaves a Host started again with Runs of its own running', async () => {
    const { value } = dependencies({ runCounts: [0, 2] })
    value.release.mockResolvedValueOnce('replaced')

    await expect(stopSessionHostForUpdate(value, { ifIdle: true })).resolves.toEqual({
      state: 'cancelled',
      activeRuns: 2,
    })
    expect(value.chooseRunHandling).not.toHaveBeenCalled()
    expect(value.release).toHaveBeenCalledOnce()
  })

  it('says why an --if-idle stop left the Host running, instead of a cancel nobody made', () => {
    const report = { state: 'cancelled', activeRuns: 2 } as const

    expect(formatHostUpdateStopReport(report, { ifIdle: true })).toBe(
      '2 agent runs are still working, so the Session Host keeps running.',
    )
    expect(formatHostUpdateStopReport(report)).toBe(
      'Update cancelled; the Session Host keeps running.',
    )
  })

  it('cancels with status 130 when Ctrl-C quits the CLI while the Host stops', async () => {
    const emitter = new EventEmitter()
    commandQuits.emitter = emitter
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    let finish: () => void = () => undefined
    const stopping = cancelUpdateOnInterrupt(
      () => new Promise<void>((resolve) => (finish = resolve)),
    )
    emitter.emit('quit')
    finish()
    await stopping

    expect(commandQuits.exit).toHaveBeenCalledWith(130)
    expect(process.stderr.write).toHaveBeenCalledWith(
      '\nUpdate cancelled. OpenWaggle was not updated.\n',
    )
  })

  it('lets a later quit, such as the installer quit, proceed once the Host has stopped', async () => {
    const emitter = new EventEmitter()
    commandQuits.emitter = emitter
    vi.mocked(commandQuits.exit).mockClear()

    await cancelUpdateOnInterrupt(async () => undefined)

    expect(emitter.listenerCount('quit')).toBe(0)
    expect(commandQuits.exit).not.toHaveBeenCalled()
  })
})
