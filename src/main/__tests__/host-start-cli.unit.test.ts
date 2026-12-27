import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '', getVersion: () => '1.2.3' } }))

const { runHostStart } = await import('../host-start-cli')

function dependencies(state: 'running' | 'gone', output: string[]) {
  const start = vi.fn(async () => fromPartial({ clientVersion: 'test' }))
  return {
    start,
    status: {
      probe: async () => {
        if (state === 'gone') throw Object.assign(new Error('gone'), { code: 'ECONNREFUSED' })
        return { hostInstanceId: 'host-1', revision: 27 }
      },
    },
    writeStdout: async (text: string) => {
      output.push(text)
    },
  }
}

describe('openwaggle host start', () => {
  it('starts the Host without a window and reports it running', async () => {
    const output: string[] = []
    const value = dependencies('running', output)
    await expect(runHostStart([], value)).resolves.toBe(0)
    expect(value.start).toHaveBeenCalledOnce()
    expect(output.join('')).toBe('Session Host: running\n')
  })

  it('reports a Host that did not come up', async () => {
    const output: string[] = []
    await expect(runHostStart(['--json'], dependencies('gone', output))).resolves.toBe(8)
    expect(output.join('')).toContain('not-running')
  })

  it('refuses arguments it does not take', async () => {
    await expect(runHostStart(['now'], dependencies('running', []))).resolves.toBe(2)
  })
})

describe('openwaggle host start and a stale Host (ADR 0110)', () => {
  function staleDependencies(
    output: string[],
    work: { activeRuns: number | null; runningActions: number },
    replaced: 'restarted' | 'kill-refused' | 'cancelled' = 'restarted',
  ) {
    const replaceStaleHost = vi.fn(async () =>
      replaced === 'restarted'
        ? ({
            state: 'restarted',
            previousHostInstanceId: 'host-1',
            hostInstanceId: 'host-2',
            killed: false,
            stoppedRuns: 0,
            hostUserLookup: 'ok',
          } as const)
        : replaced === 'cancelled'
          ? ({ state: 'cancelled', activeRuns: 1 } as const)
          : ({ state: 'kill-refused', reason: 'no-record' } as const),
    )
    const base = dependencies('running', output)
    return {
      ...base,
      replaceStaleHost,
      status: {
        ...base.status,
        lookUpOwnUser: async () => 'ok' as const,
        readHostStatus: async () => ({
          hostInstanceId: 'host-1',
          processId: 4242,
          userLookup: 'failed' as const,
          ...work,
        }),
      },
    }
  }

  it('replaces a stale Host that has no active work', async () => {
    const output: string[] = []
    const value = staleDependencies(output, { activeRuns: 0, runningActions: 0 })
    await expect(runHostStart(['--json'], value)).resolves.toBe(0)
    expect(value.replaceStaleHost).toHaveBeenCalledOnce()
    expect(JSON.parse(output.join(''))).toMatchObject({
      result: { state: 'running', hostInstanceId: 'host-2', replacedStaleHost: true },
    })
  })

  it.each([
    ['an active Run', { activeRuns: 1, runningActions: 0 }],
    ['a running Action', { activeRuns: 0, runningActions: 1 }],
    ['Runs it cannot count', { activeRuns: null, runningActions: 0 }],
  ])('leaves a stale Host with %s and exits 8', async (_label, work) => {
    const output: string[] = []
    const value = staleDependencies(output, work)
    await expect(runHostStart([], value)).resolves.toBe(8)
    expect(value.replaceStaleHost).not.toHaveBeenCalled()
    expect(output.join('')).toContain('running, but stale')
  })

  it('says a Run that started meanwhile kept the stale Host, not that replacing it failed', async () => {
    const output: string[] = []
    const value = staleDependencies(output, { activeRuns: 0, runningActions: 0 }, 'cancelled')
    await expect(runHostStart([], value)).resolves.toBe(8)
    expect(output.join('')).toContain('has active work, so it was left running')
  })

  it('exits 8 when replacing the stale Host fails', async () => {
    const output: string[] = []
    const value = staleDependencies(output, { activeRuns: 0, runningActions: 0 }, 'kill-refused')
    await expect(runHostStart(['--json'], value)).resolves.toBe(8)
    expect(JSON.parse(output.join(''))).toMatchObject({
      result: { state: 'stale', activeWork: false },
    })
  })

  it('refuses in a shell of an ended login before it starts anything', async () => {
    const output: string[] = []
    const value = dependencies('running', output)
    const exitCode = await runHostStart([], {
      ...value,
      status: { ...value.status, lookUpOwnUser: async () => 'failed' },
    })
    expect(exitCode).toBe(8)
    expect(value.start).not.toHaveBeenCalled()
  })
})
