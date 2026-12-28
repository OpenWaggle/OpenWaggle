import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getVersion: () => '0.0.0-test' } }))
vi.mock('../local-session-cli-client', () => ({ prepareLocalSessionCliClientInput: vi.fn() }))
vi.mock('../session-host/local-session-client', async () => ({
  executeLocalSessionCommand: vi.fn(),
  LocalSessionHostUpgradePendingError: (
    await import('../session-host/local-session-client-connection')
  ).LocalSessionHostUpgradePendingError,
  probeLocalSessionHost: vi.fn(),
  watchLocalSessionEvents: vi.fn(),
}))

const { readStatusReport, runStatusCli } = await import('../status-cli')
type StatusCliDependencies = NonNullable<Parameters<typeof runStatusCli>[1]>

const noArguments = { positionals: [], passthrough: [], options: new Map() }

/** A running Host with no active Runs and no Scheduled tasks. */
function dependencies(overrides: Partial<StatusCliDependencies> = {}) {
  return {
    version: () => '1.2.3',
    now: () => 0,
    prepareClientInput: async () => fromPartial({ clientVersion: 'test' }),
    probe: async () => ({ hostInstanceId: 'host-1', revision: 41 }),
    snapshotActiveRuns: async () => [],
    query: async () => fromPartial({}),
    writeStdout: async () => undefined,
    ...overrides,
  } satisfies StatusCliDependencies
}

describe('openwaggle status and a stale Session Host (ADR 0110)', () => {
  const hostStatus = (userLookup: 'ok' | 'failed' | 'unknown') => async () => ({
    hostInstanceId: 'host-1',
    processId: 4242,
    userLookup,
    activeRuns: 0,
    runningActions: 0,
  })

  it('names a stale Host in text and JSON and exits 8', async () => {
    const written: string[] = []
    const stale = dependencies({
      lookUpOwnUser: async () => 'ok',
      readHostStatus: hostStatus('failed'),
      snapshotActiveRuns: async () => [],
      writeStdout: async (text) => {
        written.push(text)
      },
    })

    expect(await runStatusCli([], stale)).toBe(8)
    expect(written.join('')).toContain('Session Host: running, but stale')
    expect(written.join('')).toContain('openwaggle host restart')

    written.length = 0
    expect(await runStatusCli(['--json'], stale)).toBe(8)
    expect(JSON.parse(written.join(''))).toMatchObject({
      result: { host: { state: 'running', stale: true } },
    })
  })

  it.each([
    ['works', 'ok', false],
    ['cannot be read', 'unknown', undefined],
  ] as const)('exits 0 when the Host lookup %s', async (_label, userLookup, stale) => {
    const written: string[] = []
    const exitCode = await runStatusCli(
      ['--json'],
      dependencies({
        lookUpOwnUser: async () => 'ok',
        readHostStatus: hostStatus(userLookup),
        snapshotActiveRuns: async () => [],
        writeStdout: async (text) => {
          written.push(text)
        },
      }),
    )
    expect(exitCode).toBe(0)
    expect(JSON.parse(written.join('')).result.host.stale).toBe(stale)
  })

  it('names nothing when the Host cannot answer its status', async () => {
    const report = await readStatusReport(
      noArguments,
      dependencies({
        readHostStatus: async () => {
          throw new Error('revision 40')
        },
      }),
      'ok',
    )
    expect(report.host).not.toHaveProperty('stale')
  })

  it('refuses in a shell of an ended login before it asks the Host anything', async () => {
    const probe = vi.fn(async () => ({ hostInstanceId: 'host-1', revision: 41 }))
    const written: string[] = []
    const exitCode = await runStatusCli(
      ['--json'],
      dependencies({ lookUpOwnUser: async () => 'failed', probe }),
    )
    expect(exitCode).toBe(8)
    expect(probe).not.toHaveBeenCalled()
    expect(written).toEqual([])
  })
})
