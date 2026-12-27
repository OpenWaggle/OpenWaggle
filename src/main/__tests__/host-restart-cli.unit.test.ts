import { PassThrough } from 'node:stream'
import type { UserLookupResult } from '@shared/domain/stale-session-host'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getVersion: () => '1.2.3' } }))
vi.mock('../local-session-cli-client', () => ({ prepareLocalSessionCliClientInput: vi.fn() }))

const { askRestartConfirmation, formatHostRestartOutcome, runHostRestart } =
  await import('../host-restart-cli')
type Dependencies = NonNullable<Parameters<typeof runHostRestart>[1]>
type Outcome = Awaited<ReturnType<Dependencies['restart']>>

const restarted: Outcome = {
  state: 'restarted',
  previousHostInstanceId: 'host-1',
  hostInstanceId: 'host-2',
  killed: false,
  stoppedRuns: 0,
  hostUserLookup: 'ok',
}

function terminal() {
  return { input: new PassThrough(), output: new PassThrough(), close: vi.fn() }
}

/** A restart that asks about `activeRuns` first, as the real one does, and then ends as `outcome`. */
function dependencies(
  input: {
    readonly own?: UserLookupResult
    readonly activeRuns?: number | null
    readonly outcome?: Outcome
    readonly terminal?: boolean
    readonly answer?: boolean
  } = {},
) {
  const output: string[] = []
  const ask = vi.fn(async () => input.answer ?? true)
  const restart = vi.fn<Dependencies['restart']>(async ({ confirmRuns }) => {
    const activeRuns = input.activeRuns === undefined ? 0 : input.activeRuns
    if (activeRuns !== 0 && !(await confirmRuns(activeRuns))) {
      return { state: 'cancelled', activeRuns }
    }
    return input.outcome ?? restarted
  })
  const value = {
    lookUpOwnUser: async () => input.own ?? 'ok',
    prepareClientInput: async () => fromPartial({ clientVersion: 'test' }),
    openTerminal: () => (input.terminal === false ? null : terminal()),
    ask,
    restart,
    writeStdout: async (text: string) => {
      output.push(text)
    },
  } satisfies Dependencies
  return { value, output, ask, restart }
}

describe('openwaggle host restart (ADR 0110)', () => {
  it('restarts an idle Host without asking', async () => {
    const { value, output, ask } = dependencies()
    await expect(runHostRestart([], value, undefined)).resolves.toBe(0)
    expect(ask).not.toHaveBeenCalled()
    expect(output.join('')).toBe('Session Host restarted.\n')
  })

  it('asks before it stops active Runs, and cancels on no', async () => {
    const { value, output, ask } = dependencies({ activeRuns: 2, answer: false })
    await expect(runHostRestart([], value, undefined)).resolves.toBe(6)
    expect(ask).toHaveBeenCalledWith(2, expect.anything())
    expect(output.join('')).toContain('Restart cancelled')
  })

  it('does not ask with --yes', async () => {
    const { value, ask } = dependencies({ activeRuns: 2, terminal: false })
    await expect(runHostRestart(['--yes'], value, undefined)).resolves.toBe(0)
    expect(ask).not.toHaveBeenCalled()
  })

  it('exits 6 with active Runs, no terminal and no --yes', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const { value } = dependencies({ activeRuns: null, terminal: false })
    await expect(runHostRestart(['--json'], value, undefined)).resolves.toBe(6)
    expect(JSON.parse(String(stderr.mock.calls.at(-1)?.[0]))).toMatchObject({
      type: 'error',
      error: { kind: 'conflict', message: expect.stringContaining('Pass --yes') },
    })
    stderr.mockRestore()
  })

  it('refuses an access profile', async () => {
    const { value, restart } = dependencies()
    await expect(runHostRestart([], value, 'reviewer')).resolves.toBe(4)
    expect(restart).not.toHaveBeenCalled()
  })

  it('refuses a shell of an ended login before the access profile', async () => {
    const { value, restart, output } = dependencies({ own: 'failed' })
    await expect(runHostRestart(['--json'], value, 'reviewer')).resolves.toBe(8)
    expect(restart).not.toHaveBeenCalled()
    expect(output).toEqual([])
  })

  it.each([
    [{ state: 'started', hostInstanceId: 'host-2', hostUserLookup: 'ok' }, 0],
    [{ state: 'kill-refused', reason: 'no-record' }, 6],
    [{ state: 'not-replaced', hostInstanceId: 'host-1' }, 6],
    [{ state: 'still-running', processId: 4242 }, 7],
    [{ state: 'start-failed', detail: 'no space left' }, 8],
  ] satisfies [Outcome, number][])('exits for %o with %i', async (outcome, exitCode) => {
    const { value } = dependencies({ outcome })
    await expect(runHostRestart([], value, undefined)).resolves.toBe(exitCode)
  })

  it('rejects arguments it does not take', async () => {
    const { value } = dependencies()
    await expect(runHostRestart(['now'], value, undefined)).resolves.toBe(2)
    await expect(runHostRestart(['--force'], value, undefined)).resolves.toBe(2)
  })

  it('says when it ended the Host and how many Runs stopped', () => {
    expect(formatHostRestartOutcome({ ...restarted, killed: true, stoppedRuns: 1 })).toBe(
      'Session Host restarted. It had not stopped 20 seconds after it was asked, so it was ended. 1 agent run was stopped.',
    )
    const refused = formatHostRestartOutcome({ state: 'kill-refused', reason: 'process-id-reused' })
    expect(refused).toContain('its process id now belongs to another process')
    expect(refused).toContain('Find it with `pgrep -fl host-boot.js`')
  })
})

describe('asking before a restart stops Runs', () => {
  it.each([
    ['y\n', true],
    ['yes\n', true],
    ['\n', false],
    ['yolo\n', false],
    ['n\n', false],
  ])('reads %j as %s', async (answer, restart) => {
    const value = terminal()
    const asked = askRestartConfirmation(2, value)
    value.input.write(answer)
    await expect(asked).resolves.toBe(restart)
    expect(value.close).toHaveBeenCalledOnce()
  })

  it('cancels when the input ends', async () => {
    const value = terminal()
    const asked = askRestartConfirmation(null, value)
    value.input.end()
    await expect(asked).resolves.toBe(false)
  })
})
