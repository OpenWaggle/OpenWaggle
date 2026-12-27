import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LocalSessionClientProtocolError,
  LocalSessionClientTimeoutError,
  LocalSessionHostUnavailableError,
  LocalSessionHostUpgradePendingError,
} from '../local-session-client-protocol-error'
import { resolveLocalSessionHostPaths } from '../local-session-paths'
import { inspectSessionHost, sessionHostRestartDependencies } from '../session-host-restart-client'
import type { SessionHostReleaseClient } from '../session-host-update-release'

const mocks = vi.hoisted(() => ({ probe: vi.fn(), execute: vi.fn() }))

vi.mock('../local-session-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../local-session-client')>()),
  probeLocalSessionHost: mocks.probe,
  executeLocalSessionCommand: mocks.execute,
}))

const client = fromPartial<SessionHostReleaseClient>({
  paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
  clientKind: 'cli',
  clientVersion: 'test',
})

function socketError(code: string, syscall = 'connect') {
  return Object.assign(new Error(code), { code, syscall })
}

const incompatible = new LocalSessionHostUnavailableError('No compatible transport revision.', {
  incompatible: true,
})

/* A Host may be ended only when it did not answer, never when it answered with a no (ADR 0110). */
describe('what a Session Host restart reads from the client’s errors', () => {
  beforeEach(() => {
    mocks.probe.mockReset().mockResolvedValue({ hostInstanceId: 'host-1' })
    mocks.execute.mockReset()
  })

  it.each([
    ['nothing listens', socketError('ECONNREFUSED'), { state: 'not-running' }],
    [
      'the handshake times out',
      new LocalSessionClientTimeoutError('Timed out.'),
      { state: 'unresponsive' },
    ],
    ['the connection breaks', socketError('ECONNRESET', 'read'), { state: 'unresponsive' }],
    [
      'the Host gives up on the handshake',
      new LocalSessionClientProtocolError('handshake_timeout', 'Timed out.'),
      { state: 'unresponsive' },
    ],
    ['the connection is reset at once', socketError('ECONNRESET'), { state: 'not-running' }],
    [
      'the connection times out',
      new LocalSessionHostUnavailableError('Timed out connecting.'),
      { state: 'unresponsive' },
    ],
    [
      'an older Host hands over',
      new LocalSessionHostUpgradePendingError(
        'host-0',
        [{ sessionId: 'session', runId: 'run' }],
        [],
      ),
      { state: 'upgrade-pending', hostInstanceId: 'host-0', blockingRuns: 1 },
    ],
  ])('reads the Host when %s', async (_label, error, found) => {
    mocks.probe.mockRejectedValue(error)
    await expect(inspectSessionHost(client)).resolves.toEqual(found)
  })

  it('knows which Host did not answer its status', async () => {
    mocks.execute.mockRejectedValue(new LocalSessionClientTimeoutError('Timed out.'))
    await expect(inspectSessionHost(client)).resolves.toEqual({
      state: 'unresponsive',
      hostInstanceId: 'host-1',
    })
  })

  it('never takes a Host of an incompatible version for one that does not answer', async () => {
    mocks.probe.mockRejectedValue(incompatible)
    await expect(inspectSessionHost(client)).rejects.toThrow('left running')
    mocks.probe.mockResolvedValue({ hostInstanceId: 'host-1' })
    mocks.execute.mockRejectedValue(incompatible)
    await expect(inspectSessionHost(client)).rejects.toThrow('left running')
  })

  it.each([
    ['nothing listens', socketError('ENOENT'), 'gone'],
    ['the connection is refused', socketError('ECONNREFUSED'), 'gone'],
    ['the connection is reset at once', socketError('ECONNRESET'), 'gone'],
    // It may be stopping: the restart waits for it to exit.
    ['the connection breaks', socketError('ECONNRESET', 'read'), 'unanswered'],
    ['the answer times out', new LocalSessionClientTimeoutError('Timed out.'), 'unanswered'],
    [
      'the Host gives up on the handshake',
      new LocalSessionClientProtocolError('handshake_timeout', 'Timed out.'),
      'unanswered',
    ],
    [
      'an older Host hands over',
      new LocalSessionHostUpgradePendingError('host-0', [], []),
      'unanswered',
    ],
    ['the versions are incompatible', incompatible, 'refused'],
    ['its credential file is missing', socketError('ENOENT', 'open'), 'refused'],
    [
      'the Host refuses',
      new LocalSessionClientProtocolError('capability_denied', 'Not allowed.'),
      'refused',
    ],
  ])('reads a failed stop when %s', (_label, error, answer) => {
    const { isHostGone, isUnanswered } = sessionHostRestartDependencies(client, {
      confirmRuns: async () => true,
    })
    const read = isHostGone(error) ? 'gone' : isUnanswered(error) ? 'unanswered' : 'refused'
    expect(read).toBe(answer)
  })
})
