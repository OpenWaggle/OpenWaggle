import { beforeEach, describe, expect, it, vi } from 'vitest'

const logged = vi.hoisted(() => ({
  lines: new Array<{ readonly level: string; readonly message: string }>(),
}))
vi.mock('../../logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: (message: string) => logged.lines.push({ level: 'info', message }),
    warn: (message: string) => logged.lines.push({ level: 'warn', message }),
    error: (message: string) => logged.lines.push({ level: 'error', message }),
  }),
}))

const published = vi.hoisted(() => ({ states: new Array<unknown>() }))
vi.mock('../../utils/broadcast', () => ({
  broadcastToWindows: (channel: string, payload: unknown) => {
    if (channel === 'app:session-host-connection-changed') published.states.push(payload)
  },
}))

const { runDesktopHeartbeat } = await import('../gui-desktop-service-lifecycle')
const { LocalSessionClientProtocolError, LocalSessionClientTimeoutError } =
  await import('../local-session-client-protocol-error')

const BEAT_MS = 1
const DRAINING = 'draining'
const OTHER = 'other'
const ACCEPTED = 'accepted'
const TIMED_OUT = 'timed-out'
type Beat = typeof DRAINING | typeof OTHER | typeof ACCEPTED | typeof TIMED_OUT

/** Beats the heartbeat with each answer in turn, then stops it. */
async function heartbeat(answers: readonly Beat[]) {
  const stopped = new AbortController()
  const pending = [...answers]
  await runDesktopHeartbeat(stopped.signal, BEAT_MS, async () => {
    const answer = pending.shift()
    if (answer === undefined) stopped.abort()
    if (answer === DRAINING) {
      // What a stopping Host answers a desktop-service request it no longer admits.
      throw new LocalSessionClientProtocolError('host_draining', 'The Session Host is stopping.', {
        retryable: true,
      })
    }
    if (answer === OTHER) throw new Error('connect ENOENT')
    if (answer === TIMED_OUT) {
      throw new LocalSessionClientTimeoutError('Timed out waiting for the Local Session Host.')
    }
    return true
  })
  return logged.lines.map(({ level, message }) => `${level}: ${message}`)
}

const STOPPING_LINE =
  'info: The Session Host is stopping and refuses desktop lease heartbeats until it stops.'
const FAILED_LINE = 'warn: Desktop lease heartbeat failed; native fences remain held.'

describe('the desktop lease heartbeat log', () => {
  beforeEach(() => {
    logged.lines.length = 0
    published.states.length = 0
  })

  it('says once that a stopping Host refuses heartbeats, and nothing after', async () => {
    const lines = await heartbeat([DRAINING, DRAINING, DRAINING, DRAINING])

    expect(lines).toEqual([STOPPING_LINE])
  })

  it('says it again for a later drain, after a heartbeat was accepted', async () => {
    const lines = await heartbeat([DRAINING, DRAINING, ACCEPTED, DRAINING, DRAINING])

    expect(lines).toEqual([STOPPING_LINE, STOPPING_LINE])
  })

  it('logs every other failed heartbeat as before, the Host gone after its drain too', async () => {
    const lines = await heartbeat([OTHER, DRAINING, OTHER, OTHER])

    expect(lines).toEqual([FAILED_LINE, STOPPING_LINE, FAILED_LINE, FAILED_LINE])
  })

  // A frozen Host keeps the event stream open and sends nothing: only its heartbeat times out.
  it('publishes the Host as unreachable while heartbeats time out, and not for a refusal', async () => {
    await heartbeat([TIMED_OUT, TIMED_OUT, DRAINING, TIMED_OUT, ACCEPTED])

    expect(published.states).toEqual([
      { status: 'unreachable', since: expect.any(Number) },
      { status: 'connected' },
      { status: 'unreachable', since: expect.any(Number) },
      { status: 'connected' },
    ])
  })
})
