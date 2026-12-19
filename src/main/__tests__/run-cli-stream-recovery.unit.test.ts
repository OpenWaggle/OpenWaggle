import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalSessionHostConnectionClosedError } from '../session-host/local-session-client-socket'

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
const { assistantItem, harness, resetSequence, RUN, settled, textDelta, transport } =
  await import('./run-cli-harness')

beforeEach(() => resetSequence())

const queryOperations = (test: ReturnType<typeof harness>) =>
  test.commands.flatMap((command) =>
    command.contract === 'session-query-v2' ? [command.request.query.operation] : [],
  )

/** What a Host that dropped this command's stream after a stall answers a subscription with. */
const cursorExpired = {
  status: 'resync-required',
  reason: 'cursor-expired',
  cursor: { hostInstanceId: 'host', sequence: 40 },
} as const

/** Starts the command and waits for its Run; `running` settles with its exit status. */
async function startedRun(test: ReturnType<typeof harness>) {
  const running = runRunCli(['task'], test.dependencies)
  await vi.waitFor(() => expect(test.stderr.join('')).toContain('started Session'))
  return { running }
}

describe('openwaggle run after its event stream drops', () => {
  it('follows the Run again from where the stream stopped while the Host still answers', async () => {
    const test = harness()
    const { running } = await startedRun(test)
    const lastEvent = textDelta('Step 1')
    await test.emit(lastEvent)
    test.failWatch(new LocalSessionHostConnectionClosedError())
    await vi.waitFor(() => expect(test.watches).toHaveLength(2))
    expect(test.watches[1]?.after).toEqual(lastEvent.cursor)
    await test.emit(textDelta(', step 2'))
    await test.emit(settled('completed'))

    expect(await running).toBe(0)
    // The progress line about the stream ends the reply line, as a tool's line does.
    expect(test.stdout.join('')).toBe('Step 1\n, step 2\n')
    expect(test.stderr.join('')).toContain('following the Run again')
    expect(queryOperations(test)).toEqual(['turns'])
  })

  it('prints the final reply from the Session when the stream missed it', async () => {
    const test = harness({ items: [assistantItem('Step 1'), assistantItem('Final answer', 2)] })
    const { running } = await startedRun(test)
    await test.emit(textDelta('Step 1'))
    test.failWatch(new LocalSessionHostConnectionClosedError())
    // The Host no longer holds the events this command missed.
    await vi.waitFor(() => expect(test.watches).toHaveLength(2))
    test.endWatch(cursorExpired)
    await vi.waitFor(() => expect(test.watches).toHaveLength(3))
    expect(test.watches[2]?.after).toBeUndefined()
    await test.emit(settled('completed'))

    expect(await running).toBe(0)
    expect(test.stdout.join('')).toBe('Step 1\nFinal answer\n')
    expect(test.stderr.join('')).toContain("the Run's final message, from the Session")
  })

  it('prints the final reply when the Run ended while the stream was down', async () => {
    let status = 'active'
    const test = harness({
      turns: () => [{ runId: RUN, status }],
      items: [assistantItem('Final answer')],
    })
    const { running } = await startedRun(test)
    status = 'completed'
    test.endWatch({ ...cursorExpired, reason: 'slow-consumer' })

    expect(await running).toBe(0)
    expect(test.stdout.join('')).toBe('Final answer\n')
  })

  it('does not print again a reply it streamed in full after following the Run again', async () => {
    const test = harness({ items: [assistantItem('Final answer')] })
    const { running } = await startedRun(test)
    test.endWatch({ ...cursorExpired, reason: 'slow-consumer' })
    await vi.waitFor(() => expect(test.watches).toHaveLength(2))
    await test.emit(
      transport({ type: 'message_start', timestamp: 1, messageId: 'm-2', role: 'assistant' }),
    )
    await test.emit(textDelta('Final answer'))
    await test.emit(settled('completed'))

    expect(await running).toBe(0)
    expect(test.stdout.join('')).toBe('Final answer\n')
    expect(queryOperations(test)).not.toContain('items')
  })

  it('prints the final reply a stream without replay missed, after a later stream is replayed', async () => {
    const test = harness({ items: [assistantItem('Step 1'), assistantItem('Final answer', 2)] })
    const { running } = await startedRun(test)
    await test.emit(textDelta('Step 1'))
    test.failWatch(new LocalSessionHostConnectionClosedError())
    await vi.waitFor(() => expect(test.watches).toHaveLength(2))
    // The Host no longer holds what this command missed: the next stream starts from now.
    test.endWatch(cursorExpired)
    await vi.waitFor(() => expect(test.watches).toHaveLength(3))
    expect(test.watches[2]?.after).toBeUndefined()
    await test.emit(textDelta(' more'))
    // That stream drops too, and the one after it replays what it missed.
    test.failWatch(new LocalSessionHostConnectionClosedError())
    await vi.waitFor(() => expect(test.watches).toHaveLength(4))
    expect(test.watches[3]?.after).toBeDefined()
    await test.emit(settled('completed'))

    expect(await running).toBe(0)
    // Review 1 of the rev 4 fixes: the replay restored the state from before the first loss, so
    // the part the stream without replay missed was never printed.
    expect(test.stderr.join('')).toContain("the Run's final message, from the Session")
    expect(test.stdout.join('')).toContain('Final answer')
  })
})
