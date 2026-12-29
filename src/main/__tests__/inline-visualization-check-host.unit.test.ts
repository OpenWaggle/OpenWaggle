import { describe, expect, it } from 'vitest'
import {
  type CheckHostTimers,
  createCheckHost,
} from '../inline-visualization-assets/check-host/check-host'

const PREFIX = 'openwaggle:inline-visualization:'
const CAPABILITY = 'a'.repeat(32)
const UNRESPONSIVE_MS = 10_000
const HEARTBEAT_MS = 5_000
const LOAD_CAP_MS = 60_000

/** Timers that fire only when the test advances the clock. */
function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map<
    number,
    { readonly at: number; readonly every?: number; readonly run: () => void }
  >()
  const api: CheckHostTimers = {
    setTimeout: (run, delay) => {
      const id = nextId++
      timers.set(id, { at: now + delay, run })
      return id
    },
    clearTimeout: (id) => void timers.delete(Number(id)),
    setInterval: (run, delay) => {
      const id = nextId++
      timers.set(id, { at: now + delay, every: delay, run })
      return id
    },
    clearInterval: (id) => void timers.delete(Number(id)),
  }
  function advance(ms: number) {
    const target = now + ms
    while (true) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .toSorted(([, left], [, right]) => left.at - right.at)[0]
      if (due === undefined) break
      const [id, timer] = due
      now = timer.at
      if (timer.every === undefined) timers.delete(id)
      else timers.set(id, { ...timer, at: now + timer.every })
      timer.run()
    }
    now = target
  }
  return { api, advance }
}

interface TestFrameMessageData {
  readonly capability?: string
  readonly height?: number
  readonly kind?: string
  readonly phase?: string
  readonly errorType?: string
  readonly message?: string
  readonly line?: number
  readonly count?: number
  readonly reason?: string
}

function host() {
  const clock = fakeClock()
  const posted: unknown[] = []
  const checkHost = createCheckHost({
    timers: clock.api,
    unresponsiveMs: UNRESPONSIVE_MS,
    heartbeatMs: HEARTBEAT_MS,
    postToFrame: (message) => posted.push(message),
    theme: { colorScheme: 'dark' },
  })
  const send = (name: string, data: TestFrameMessageData = {}, capability = CAPABILITY) => {
    checkHost.handleMessage({ type: `${PREFIX}${name}`, capability, ...data })
  }
  return { checkHost, clock, posted, send }
}

describe("the check page's rules for a frame", () => {
  it('starts unready, and is ready once the frame says so, answering with the theme', () => {
    const { checkHost, posted, send } = host()
    checkHost.begin()
    send('bootstrap')
    expect(checkHost.snapshot()).toMatchObject({
      bootstrapped: true,
      ready: false,
      endReason: null,
    })

    send('ready')

    expect(checkHost.snapshot().ready).toBe(true)
    expect(posted).toEqual([{ type: `${PREFIX}theme`, theme: { colorScheme: 'dark' } }])
  })

  it('ends a frame that is not ready within ten seconds', () => {
    const { checkHost, clock, send } = host()
    checkHost.begin()
    send('bootstrap')

    clock.advance(UNRESPONSIVE_MS - 1)
    expect(checkHost.snapshot().endReason).toBeNull()
    clock.advance(1)

    expect(checkHost.snapshot().endReason).toBe('unresponsive')
  })

  it('keeps a slow script alive past unresponsiveMs while it answers heartbeats, then becomes ready', () => {
    const { checkHost, clock, posted, send } = host()
    checkHost.begin()
    send('bootstrap')

    clock.advance(HEARTBEAT_MS)
    expect(posted).toEqual([{ type: `${PREFIX}health-check` }])
    send('pong')

    clock.advance(HEARTBEAT_MS)
    expect(posted).toHaveLength(2)
    send('pong')

    clock.advance(HEARTBEAT_MS)
    expect(checkHost.snapshot().endReason).toBeNull()
    send('ready')

    expect(checkHost.snapshot()).toMatchObject({ ready: true, endReason: null })
  })

  it('ends a frame that keeps answering pong without ever becoming ready once loadCapMs elapses', () => {
    const { checkHost, clock, send } = host()
    checkHost.begin()
    send('bootstrap')

    for (let elapsed = HEARTBEAT_MS; elapsed < LOAD_CAP_MS; elapsed += HEARTBEAT_MS) {
      clock.advance(HEARTBEAT_MS)
      expect(checkHost.snapshot().endReason).toBeNull()
      send('pong')
    }
    clock.advance(HEARTBEAT_MS - 1)
    expect(checkHost.snapshot().endReason).toBeNull()
    clock.advance(1)

    expect(checkHost.snapshot().endReason).toBe('unresponsive')
  })

  it('pings on its heartbeat and ends a frame that never answers', () => {
    const { checkHost, clock, posted, send } = host()
    checkHost.begin()
    send('bootstrap')
    send('ready')
    posted.length = 0

    clock.advance(HEARTBEAT_MS)
    expect(posted).toEqual([{ type: `${PREFIX}health-check` }])
    expect(checkHost.snapshot().pingPending).toBe(true)
    clock.advance(UNRESPONSIVE_MS)

    expect(checkHost.snapshot().endReason).toBe('unresponsive')
  })

  it('counts any authenticated message as the answer to a ping', () => {
    const { checkHost, clock, send } = host()
    checkHost.begin()
    send('bootstrap')
    send('ready')
    clock.advance(HEARTBEAT_MS)

    send('resize', { height: 300 })
    clock.advance(HEARTBEAT_MS - 1)

    expect(checkHost.snapshot()).toMatchObject({
      pingsAnswered: 1,
      pingPending: false,
      height: 300,
      endReason: null,
    })
  })

  it('pings on demand', () => {
    const { checkHost, posted, send } = host()
    checkHost.begin()
    send('bootstrap')
    send('ready')
    posted.length = 0

    checkHost.pingNow()

    expect(posted).toEqual([{ type: `${PREFIX}health-check` }])
    expect(checkHost.snapshot().pingPending).toBe(true)
  })

  it('ends a frame that speaks under another capability', () => {
    const { checkHost, send } = host()
    checkHost.begin()
    send('bootstrap')

    send('resize', { height: 10 }, 'b'.repeat(32))

    expect(checkHost.snapshot().endReason).toBe('protocol-lost')
  })

  it('ends a frame whose runtime bootstraps again under a new capability', () => {
    const { checkHost, send } = host()
    checkHost.begin()
    send('bootstrap')

    send('bootstrap', { capability: 'c'.repeat(32) })

    expect(checkHost.snapshot().endReason).toBe('navigated')
  })

  it('ends a frame whose iframe loads a second document', () => {
    const { checkHost, send } = host()
    checkHost.begin()
    checkHost.frameLoaded()
    send('bootstrap')
    expect(checkHost.snapshot().endReason).toBeNull()

    checkHost.frameLoaded()
    expect(checkHost.snapshot().endReason).toBeNull()
    checkHost.frameLoaded()

    expect(checkHost.snapshot().endReason).toBe('navigated')
  })

  it('ignores a message before the bootstrap and one with a short capability', () => {
    const { checkHost, send } = host()
    checkHost.begin()

    send('resize', { height: 10 })
    send('bootstrap', { capability: 'short' })

    expect(checkHost.snapshot()).toMatchObject({
      bootstrapped: false,
      height: null,
      endReason: null,
    })
  })

  it('records the errors a frame reports without ending it, bounded as the window bounds them', () => {
    const { checkHost, send } = host()
    checkHost.begin()
    send('bootstrap')
    send('ready')

    send('frame-error', {
      kind: 'script-error',
      phase: 'load',
      errorType: 'TypeError',
      message: 'x'.repeat(500),
      line: 7,
    })
    send('frame-error', { kind: 'nonsense', phase: 'load', errorType: 'x', message: 'y' })
    send('error-repeats', { count: 3 })

    const snapshot = checkHost.snapshot()
    expect(snapshot.errors).toHaveLength(1)
    expect(snapshot.errors[0]?.message).toHaveLength(300)
    expect(snapshot.errors[0]?.line).toBe(7)
    expect(snapshot.repeatedErrors).toBe(3)
    expect(snapshot.endReason).toBeNull()
  })

  it.each([
    [0, 1],
    [50_000, 10_000],
    [123.2, 124],
  ])('bounds a reported height of %s to %s', (reported, bounded) => {
    const { checkHost, send } = host()
    checkHost.begin()
    send('bootstrap')

    send('resize', { height: reported })

    expect(checkHost.snapshot().height).toBe(bounded)
  })

  it('keeps the reason the host could not read the source', () => {
    const { checkHost, send } = host()
    checkHost.begin()
    send('bootstrap')

    send('error', { reason: 'missing' })

    expect(checkHost.snapshot().sourceError).toBe('missing')
  })

  it('stops answering once the frame ended', () => {
    const { checkHost, send } = host()
    checkHost.begin()
    send('bootstrap')
    send('bootstrap', { capability: 'c'.repeat(32) })

    send('resize', { height: 99 })

    expect(checkHost.snapshot()).toMatchObject({ endReason: 'navigated', height: null })
  })
})
