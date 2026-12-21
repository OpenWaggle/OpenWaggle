import type { LocalSessionCommandResult } from '@shared/types/local-session-protocol'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeNodeChildScriptRuntime } from '../adapters/node-host/node-child-script-runtime'
import { bindHostChildScriptRuntime } from '../host-shell/child-runtime'
import { testChildScriptRuntime } from '../test-support/child-script-sources'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getVersion: () => '1.2.3', on: vi.fn(), off: vi.fn() },
}))
vi.mock('../local-session-cli-client', () => ({ prepareLocalSessionCliClientInput: vi.fn() }))
vi.mock('../session-host/local-session-client', async () => ({
  executeLocalSessionCommand: vi.fn(),
  LocalSessionHostUpgradePendingError: (
    await import('../session-host/local-session-client-connection')
  ).LocalSessionHostUpgradePendingError,
  probeLocalSessionHost: vi.fn(),
  watchLocalSessionEvents: vi.fn(),
}))

const { formatHostStopReport, runHostCli, stopHost } = await import('../host-cli')
const { LocalSessionHostUpgradePendingError } =
  await import('../session-host/local-session-client-connection')
const { parseMcpCliArguments } = await import('../mcp-cli-arguments')
type HostCliDependencies = NonNullable<Parameters<typeof runHostCli>[1]>

const unavailable = () => Object.assign(new Error('gone'), { code: 'ECONNREFUSED' })

function dependencies(input: {
  readonly probes: readonly ('running' | 'replaced' | 'gone' | 'old' | 'refusing')[]
  readonly blockingRuns?: number
  readonly blockingActions?: number
  readonly output?: string[]
  readonly updateStop?: HostCliDependencies['updateStop']
}) {
  const probes = [...input.probes]
  const execute = vi.fn<() => Promise<LocalSessionCommandResult>>(async () =>
    fromPartial({
      contract: 'local-host-v1',
      response: {
        contractVersion: 1,
        operation: 'stop',
        hostInstanceId: 'host-1',
        blockingRuns: input.blockingRuns ?? 0,
        blockingActions: input.blockingActions ?? 0,
      },
    }),
  )
  let time = 0
  const value: HostCliDependencies = {
    status: {
      version: () => '1.2.3',
      now: () => time,
      prepareClientInput: async () => fromPartial({ clientVersion: 'test' }),
      probe: async () => {
        const next = probes.length > 1 ? probes.shift() : probes[0]
        if (next === 'gone') throw unavailable()
        if (next === 'refusing') throw new Error('The Session Host is stopping.')
        if (next === 'old') throw new LocalSessionHostUpgradePendingError('old', [], [])
        return { hostInstanceId: next === 'replaced' ? 'host-2' : 'host-1', revision: 19 }
      },
      snapshotActiveRuns: async () => [],
      query: async () => fromPartial({}),
      writeStdout: async () => undefined,
    },
    updateStop: input.updateStop ?? (() => fromPartial({})),
    execute,
    now: () => time,
    wait: async (milliseconds) => {
      time += milliseconds
    },
    writeStdout: async (text) => {
      input.output?.push(text)
    },
  }
  return { value, execute }
}

const args = (...values: string[]) => parseMcpCliArguments(values)

beforeEach(() => vi.clearAllMocks())

describe('openwaggle host stop', () => {
  it('does nothing when no Session Host is running', async () => {
    const test = dependencies({ probes: ['gone'] })

    expect(await stopHost(args(), test.value)).toEqual({ state: 'not-running' })
    expect(test.execute).not.toHaveBeenCalled()
  })

  it('asks a running Host to stop and reports the Runs it waits for', async () => {
    const test = dependencies({ probes: ['running'], blockingRuns: 2, blockingActions: 1 })

    const report = await stopHost(args(), test.value)

    expect(report).toEqual({
      state: 'stopping',
      hostInstanceId: 'host-1',
      blockingRuns: 2,
      blockingActions: 1,
    })
    expect(formatHostStopReport(report)).toBe(
      "Session Host refuses new requests and stops once its 2 active Runs and a running Action finish.\nTo stop it sooner, pause queued Follow-ups with 'openwaggle hive queue-pause <session-id> --queue-revision <n>', interrupt Runs with 'openwaggle hive interrupt <session-id> --expected-run <run-id>', and stop Actions in the desktop app.",
    )
    const oneRun = {
      state: 'stopping',
      hostInstanceId: 'host-1',
      blockingRuns: 1,
      blockingActions: 0,
    } as const
    expect(
      formatHostStopReport({ ...oneRun, blockingRuns: null, blockingActions: 1 }).split('\n')[0],
    ).toBe(
      'Session Host refuses new requests and stops once its active Runs and running Actions, if any, finish.',
    )
    expect(formatHostStopReport(oneRun).split('\n')[0]).toBe(
      'Session Host refuses new requests and stops once its active Run finishes.',
    )
    expect(test.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: {
          contract: 'local-host-v1',
          request: { contractVersion: 1, operation: 'stop' },
        },
      }),
    )
  })

  it('waits until the Host exits with --wait', async () => {
    const test = dependencies({ probes: ['running', 'running', 'running', 'gone'] })

    expect(await stopHost(args('--wait'), test.value)).toMatchObject({ state: 'stopped' })
  })

  it('keeps waiting while a shutting-down Host refuses new connections', async () => {
    const test = dependencies({ probes: ['running', 'refusing', 'refusing', 'gone'] })

    expect(await stopHost(args('--wait'), test.value)).toMatchObject({ state: 'stopped' })
  })

  it('recognizes a new Host started by the desktop app while waiting', async () => {
    const test = dependencies({ probes: ['running', 'running', 'replaced'] })

    expect(await stopHost(args('--wait'), test.value)).toMatchObject({ state: 'replaced' })
  })

  it('times out when active work outlasts --timeout-ms', async () => {
    const output: string[] = []
    const test = dependencies({ probes: ['running'], output })

    expect(await runHostCli(['stop', '--wait', '--timeout-ms', '1000'], test.value)).toBe(7)
    expect(output.join('')).toContain('still stopping')
  })

  it('leaves an older Host to its own handover instead of sending a command it cannot read', async () => {
    const test = dependencies({ probes: ['old'] })

    expect(await stopHost(args(), test.value)).toMatchObject({
      state: 'upgrade-pending',
      blockingRuns: 0,
    })
    expect(test.execute).not.toHaveBeenCalled()
  })

  it('waits for an older Host to hand over with --wait', async () => {
    const test = dependencies({ probes: ['old', 'old', 'gone'] })

    expect(await stopHost(args('--wait'), test.value)).toMatchObject({ state: 'stopped' })
    expect(test.execute).not.toHaveBeenCalled()
  })

  it('checks --timeout-ms before asking the Host to stop', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const test = dependencies({ probes: ['running'] })

    expect(await runHostCli(['stop', '--wait', '--timeout-ms', '0'], test.value)).toBe(2)
    expect(test.execute).not.toHaveBeenCalled()
    stderr.mockRestore()
  })

  it('refuses to stop the Host under an access profile', async () => {
    const test = dependencies({ probes: ['running'] })

    await expect(stopHost(args(), test.value, 'reviewer')).rejects.toThrow(
      "requires the local user's authorization",
    )
    expect(test.execute).not.toHaveBeenCalled()
  })

  it('rejects misplaced options and unknown commands', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const test = dependencies({ probes: ['running'] })

    expect(await runHostCli(['stop', '--timeout-ms', '10'], test.value)).toBe(2)
    expect(await runHostCli(['stop', '--if-idle'], test.value)).toBe(2)
    expect(stderr).toHaveBeenLastCalledWith(
      'error [usage]: --if-idle requires --update; a plain stop never asks about active Runs, it lets them finish.\n',
    )
    expect(await runHostCli(['stop', 'now'], test.value)).toBe(2)
    expect(await runHostCli(['restart'], test.value)).toBe(2)
    // Only the standalone build's boot entry runs `host run` (ADR 0095).
    expect(await runHostCli(['run'], test.value)).toBe(2)
    expect(stderr).toHaveBeenLastCalledWith(expect.stringContaining('openwaggle host start'))
    expect(await runHostCli(['run', '--json'], test.value)).toBe(2)
    expect(stderr).toHaveBeenLastCalledWith(expect.stringContaining('takes no options'))
    expect(test.execute).not.toHaveBeenCalled()
    stderr.mockRestore()
  })

  it('prints usage and routes host status to the status command', async () => {
    const output: string[] = []
    const test = dependencies({ probes: ['gone'], output })

    expect(await runHostCli([], test.value)).toBe(0)
    expect(await runHostCli(['--help'], test.value)).toBe(0)
    expect(output.join('')).toContain('openwaggle host stop [--wait')
    // `host run` is the standalone build's (ADR 0095); the desktop app's binary does not run it.
    expect(output.join('')).not.toContain('host run')
    const statusOutput: string[] = []
    const status = {
      ...test.value,
      status: {
        ...test.value.status,
        writeStdout: async (text: string) => {
          statusOutput.push(text)
        },
      },
    }
    expect(await runHostCli(['status'], status)).toBe(0)
    expect(statusOutput.join('')).toContain('Session Host: not running')
    statusOutput.length = 0
    expect(await runHostCli(['status', '--help'], status)).toBe(0)
    expect(statusOutput.join('')).toContain('openwaggle status [--json]')
  })
})

describe('host stop --update', () => {
  function updateStop(state: 'stopped' | 'cancelled' | 'desktop-open' | 'timed-out' | 'refused') {
    return () => ({
      desktopAppRunning: () => state === 'desktop-open',
      countActiveRuns: async () => ({
        activeRuns: state === 'cancelled' ? 1 : 0,
        handingOver: false,
      }),
      chooseRunHandling: async () => 'cancel' as const,
      release: async () =>
        state === 'timed-out' || state === 'refused' ? state : ('stopped' as const),
      progress: () => undefined,
      wait: async () => undefined,
    })
  }

  it.each([
    ['stopped', 0, 'Session Host stopped for the update.'],
    ['cancelled', 6, 'Update cancelled; the Session Host keeps running.'],
    ['desktop-open', 6, 'OpenWaggle is open, so it keeps its Session Host.'],
    ['timed-out', 7, 'Session Host is still stopping'],
    ['refused', 1, 'did not accept the update stop'],
  ] as const)('reports %s with exit code %i', async (state, exitCode, message) => {
    const output: string[] = []
    const { value } = dependencies({ probes: ['running'], output, updateStop: updateStop(state) })

    await expect(runHostCli(['stop', '--update'], value)).resolves.toBe(exitCode)
    expect(output.join('')).toContain(message)
  })

  it('reports the state for the install script as JSON', async () => {
    const output: string[] = []
    const { value } = dependencies({
      probes: ['running'],
      output,
      updateStop: updateStop('stopped'),
    })

    await expect(runHostCli(['stop', '--update', '--json'], value)).resolves.toBe(0)
    expect(JSON.parse(output.join(''))).toMatchObject({
      command: 'host stop',
      result: { state: 'stopped', activeRuns: 0 },
    })
  })

  it('with --if-idle, never asks and leaves a Host with active Runs running', async () => {
    const output: string[] = []
    const chooseRunHandling = vi.fn(async () => 'now' as const)
    const { value } = dependencies({
      probes: ['running'],
      output,
      updateStop: () => ({ ...updateStop('cancelled')(), chooseRunHandling }),
    })

    await expect(runHostCli(['stop', '--update', '--if-idle'], value)).resolves.toBe(6)
    await expect(runHostCli(['stop', '--if-idle', '--update', '--json'], value)).resolves.toBe(6)

    expect(chooseRunHandling).not.toHaveBeenCalled()
    expect(output[0]).toBe('1 agent run is still working, so the Session Host keeps running.\n')
    expect(JSON.parse(output[1] ?? '')).toMatchObject({
      command: 'host stop',
      result: { state: 'cancelled', activeRuns: 1 },
    })
  })

  it('always waits, so it refuses --wait and --timeout-ms', async () => {
    const { value } = dependencies({ probes: ['running'], updateStop: updateStop('stopped') })

    await expect(runHostCli(['stop', '--update', '--wait'], value)).resolves.toBe(2)
  })
})

describe('openwaggle host help on the standalone build (ADR 0095)', () => {
  afterEach(() => {
    bindHostChildScriptRuntime(testChildScriptRuntime)
  })

  it('lists host run, which only that build runs', async () => {
    bindHostChildScriptRuntime(
      makeNodeChildScriptRuntime({ executablePath: process.execPath, electronVersion: undefined }),
    )
    const output: string[] = []
    const test = dependencies({ probes: ['gone'], output })

    expect(await runHostCli(['--help'], test.value)).toBe(0)
    expect(output.join('')).toContain('openwaggle host run ')
    expect(output.join('')).toContain("'host run' is what the Linux server install's service runs")
    // No desktop app runs beside it to start a new Host or stop its own for an update.
    expect(output.join('')).not.toContain('desktop app')
    expect(output.join('')).toContain('the command returns once its process is\ngone.\n\n')
  })

  it('keeps telling the desktop build what the open desktop app does', async () => {
    const output: string[] = []
    const test = dependencies({ probes: ['gone'], output })

    expect(await runHostCli(['--help'], test.value)).toBe(0)
    expect(output.join('')).toContain(
      'If the desktop app is open it starts a new Host when it next needs one.',
    )
    expect(output.join('')).toContain('It does nothing while the desktop app is open')
  })
})
