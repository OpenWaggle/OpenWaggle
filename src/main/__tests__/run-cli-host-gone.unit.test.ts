import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalSessionClientTimeoutError } from '../session-host/local-session-client-protocol-error'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getVersion: () => '0.0.0-test' } }))
vi.mock('../cli-stdout', () => ({
  cliStdoutIsTerminal: () => false,
  writeCliStdout: async () => undefined,
}))
vi.mock('../local-session-cli-client', () => ({ createLocalSessionCliClientInput: vi.fn() }))
vi.mock('../session-host/local-session-client', () => ({
  executeLocalSessionCommand: vi.fn(),
  watchLocalSessionEvents: vi.fn(),
}))

const { runRunCli } = await import('../run-cli')
const { harness, resetSequence, RUN, settled } = await import('./run-cli-harness')

type Execute = ReturnType<typeof harness>['dependencies']['execute']

beforeEach(() => resetSequence())

/** What a connect to an endpoint nothing listens on fails with: the Host has exited. */
function noListener(code: 'ENOENT' | 'ECONNREFUSED' = 'ENOENT') {
  return Object.assign(new Error(`connect ${code} /tmp/openwaggle/host.sock`), {
    code,
    syscall: 'connect',
  })
}

/** Every command but the launch fails with `error`, as against a Host that is gone. */
function failingAfterLaunch(test: ReturnType<typeof harness>, error: () => Error) {
  const execute: Execute = async (input) => {
    if (input.payload.contract === 'session-lifecycle-v2') return test.dependencies.execute(input)
    throw error()
  }
  return execute
}

describe('openwaggle run when the Session Host stops listening', () => {
  it('stops waiting with the Host-unavailable exit when an interrupt finds no Host', async () => {
    const test = harness()
    const running = runRunCli(['task'], {
      ...test.dependencies,
      execute: failingAfterLaunch(test, () => noListener()),
    })
    await vi.waitFor(() => expect(test.stderr.join('')).toContain('started Session'))
    test.interrupt()

    expect(await running).toBe(8)
    expect(test.stderr.join('')).toContain('the Session Host exited before the Run finished')
  })

  it('exits 8 once a silent stream outlives the Host that served it', async () => {
    const test = harness()
    const running = runRunCli(['task'], {
      ...test.dependencies,
      execute: failingAfterLaunch(test, () => noListener('ECONNREFUSED')),
      streamCheckIntervalMs: 5,
    })

    expect(await running).toBe(8)
    expect(test.stderr.join('')).toContain('the Session Host exited before the Run finished')
  })

  it('settles with the Run that a new Host found interrupted by the old Host exiting', async () => {
    const test = harness({ turns: [{ runId: RUN, status: 'interrupted-by-host-loss' }] })
    const running = runRunCli(['task'], { ...test.dependencies, streamCheckIntervalMs: 5 })

    expect(await running).toBe(8)
    expect(test.stderr.join('')).toContain('Run stopped because the Session Host exited.')
  })

  it('keeps waiting while the Host is too busy to answer', async () => {
    const test = harness()
    let checks = 0
    const running = runRunCli(['task'], {
      ...test.dependencies,
      execute: async (input) => {
        if (input.payload.contract === 'session-lifecycle-v2') {
          return test.dependencies.execute(input)
        }
        checks += 1
        throw new LocalSessionClientTimeoutError('Timed out waiting for the Local Session Host.')
      },
      streamCheckIntervalMs: 5,
    })
    await vi.waitFor(() => expect(checks).toBeGreaterThan(2))
    await test.emit(settled('completed'))

    expect(await running).toBe(0)
    expect(test.stderr.join('')).not.toContain("could not read the Run's status")
  })
})
