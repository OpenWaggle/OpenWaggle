import { TERMINAL } from '@shared/constants/resource-limits'
import { afterEach, describe, expect, it } from 'vitest'
import {
  joined,
  offsetGaps,
  openReady,
  startTerminalApp,
  startTerminalHost,
  type TerminalApp,
  type TestPage,
  waitFor,
  waitMarker,
} from './terminal-host-server.test-harness'

const LINE = '0123456789'.repeat(7)
const FLOOD_BYTES = 50 * 1000 * 1000
/** What one terminal may hold for a renderer that is slow to acknowledge (plan §4.1). */
const BACKLOG_BOUND_BYTES = 2 * 1024 * 1024

let host: Awaited<ReturnType<typeof startTerminalHost>> | null = null
let app: TerminalApp | null = null

afterEach(async () => {
  app?.close()
  app = null
  await host?.stop()
  host = null
})

async function start() {
  host = await startTerminalHost()
  app = startTerminalApp(host.paths)
  return { host, app }
}

function between(text: string, begin: string, end: string) {
  const from = text.indexOf(begin)
  const to = text.indexOf(end, from + begin.length)
  return from < 0 || to < 0 ? null : text.slice(from + begin.length, to)
}

/** The `N<i>` lines a page drew, in order. */
function numbersIn(text: string) {
  return text
    .split('\r\n')
    .map((line) => line.trim())
    .filter((line) => /^N\d+$/.test(line))
    .map((line) => Number(line.slice(1)))
}

describe('terminal flow control over the real Host server', () => {
  it('delivers a 50 MB flood byte exact to a renderer slow to acknowledge, holding the PTY', async () => {
    const { host, app } = await start()
    const page = app.page('1.0', 'now')
    await openReady(app, 'session-1', 'main', page)
    const record = host.record('session-1', 'main')
    if (!record) throw new Error('The terminal has no record.')
    page.ack = 20
    let maxBacklog = 0
    let pauses = 0
    let resumes = 0
    let wasPaused = false
    const sampler = setInterval(() => {
      maxBacklog = Math.max(
        maxBacklog,
        record.pendingOutputBytes + (record.inFlightOutput?.byteLength ?? 0),
      )
      const paused = record.live?.outputPaused === true
      if (paused && !wasPaused) pauses += 1
      if (!paused && wasPaused) resumes += 1
      wasPaused = paused
    }, 2)
    try {
      await app.write(
        'session-1',
        'main',
        `printf 'BEG''IN\\n'; yes ${LINE} | head -c ${String(FLOOD_BYTES)}; printf '\\nEN''D\\n'\n`,
      )
      await waitMarker(page, '\r\nEND\r\n', 170_000)
    } finally {
      clearInterval(sampler)
    }
    const body = between(joined(page), 'BEGIN\r\n', '\r\nEND')?.replaceAll('\r\n', '\n') ?? ''
    const expected = `${LINE}\n`.repeat(Math.ceil(FLOOD_BYTES / (LINE.length + 1)))

    expect(offsetGaps(page.outputs)).toEqual([])
    expect(body.length).toBe(FLOOD_BYTES)
    expect(body === expected.slice(0, FLOOD_BYTES)).toBe(true)
    expect(maxBacklog).toBeLessThan(BACKLOG_BOUND_BYTES)
    expect(pauses).toBeGreaterThan(0)
    expect(resumes).toBeGreaterThan(0)
  }, 180_000)

  it('keeps a flood flowing byte exact across the start of a drain', async () => {
    const { host, app } = await start()
    const page = app.page('1.0', 5)
    await openReady(app, 'session-1', 'main', page)
    const flood = 8 * 1000 * 1000
    await app.write(
      'session-1',
      'main',
      `printf 'BEG''IN\\n'; yes ${LINE} | head -c ${String(flood)}; printf '\\nEN''D\\n'\n`,
    )
    await waitFor(() => page.outputs.length > 20, 20_000, 'output before the drain')
    // A Run keeps the Host draining instead of stopping, as during `openwaggle host stop`.
    const releaseRun = host.liveness.acquire('run')
    host.liveness.requestDrain('stop')
    try {
      await waitMarker(page, '\r\nEND\r\n', 60_000)
    } finally {
      releaseRun()
    }
    const body = between(joined(page), 'BEGIN\r\n', '\r\nEND')?.replaceAll('\r\n', '\n') ?? ''
    const expected = `${LINE}\n`.repeat(Math.ceil(flood / (LINE.length + 1)))

    expect(offsetGaps(page.outputs)).toEqual([])
    expect(body.length).toBe(flood)
    expect(body === expected.slice(0, flood)).toBe(true)
  }, 90_000)

  it('keeps a running terminal streaming after another one closes during a drain', async () => {
    const { host, app } = await start()
    const page = app.page('1.0')
    await openReady(app, 'session-1', 'ticker', page)
    await openReady(app, 'session-1', 'other', page)
    await app.write(
      'session-1',
      'ticker',
      'i=0; while :; do echo T$i; i=$((i+1)); sleep 0.05; done\n',
    )
    await waitMarker(page, 'T5', 10_000)
    const releaseRun = host.liveness.acquire('run')
    host.liveness.requestDrain('stop')
    try {
      await app.request('terminal:close', app.lane('session-1', 'other'), [
        'session-1',
        'other',
        true,
      ])
      const seen = page.outputs.length
      await waitFor(() => page.outputs.length > seen + 20, 10_000, 'ticks after the close')
    } finally {
      releaseRun()
    }
  }, 60_000)

  it('keeps a running terminal streaming after a new terminal is refused during a drain', async () => {
    const { host, app } = await start()
    const page = app.page('1.0')
    await openReady(app, 'session-1', 'ticker', page)
    await app.write(
      'session-1',
      'ticker',
      'i=0; while :; do echo T$i; i=$((i+1)); sleep 0.05; done\n',
    )
    await waitMarker(page, 'T5', 10_000)
    const releaseRun = host.liveness.acquire('run')
    host.liveness.requestDrain('stop')
    try {
      await expect(app.open('session-1', 'second', '1.0')).rejects.toMatchObject({
        code: 'host_draining',
      })
      await app.request('terminal:detach', app.lane('session-1', 'second'), [
        'session-1',
        'second',
        '1.0',
      ])
      const seen = page.outputs.length
      await waitFor(() => page.outputs.length > seen + 20, 10_000, 'ticks after the refusal')
    } finally {
      releaseRun()
    }
  }, 60_000)

  it('loses and repeats nothing when the connection drops mid-stream and the pane reattaches', async () => {
    const { host, app } = await start()
    const page = app.page('1.0', 2)
    await openReady(app, 'session-1', 'main', page)
    const pid = host.record('session-1', 'main')?.live?.pid
    const next: TestPage = app.page('1.0-next', 2)
    const reattached: { current: ReturnType<TerminalApp['open']> | null } = { current: null }
    app.onReconnected(() => {
      // GUI main asks the pane to reattach; the pane resets and opens again on its page.
      page.alive = false
      app.pages.set('1.0', next)
      reattached.current = app.open('session-1', 'main', '1.0')
    })
    await app.write(
      'session-1',
      'main',
      "i=0; while [ $i -lt 60000 ]; do echo N$i; i=$((i+1)); done; printf 'DO''NE\\n'\n",
    )
    await waitFor(() => page.outputs.length > 20, 20_000, 'output before the drop')

    app.dropSocket()
    await waitFor(() => reattached.current !== null, 10_000, 'the reconnect')
    const snapshot = await (reattached.current ?? Promise.reject(new Error('No reattach.')))
    await waitMarker(next, 'DONE', 90_000)

    const first = next.outputs[0]
    if (!first) throw new Error('The reattached page drew nothing.')
    const skipped = Math.max(snapshot.outputBytes - first.startOffset, 0)
    const live = Buffer.from(joined(next), 'utf8').subarray(skipped).toString('utf8')
    const drawn = numbersIn(snapshot.history + live)
    const seen = new Set(drawn)
    const missing: number[] = []
    for (let n = drawn[0] ?? 0; n < 60_000; n += 1) if (!seen.has(n)) missing.push(n)
    const old = numbersIn(joined(page))

    expect(app.connects()).toBeGreaterThan(1)
    expect(host.record('session-1', 'main')?.live?.pid).toBe(pid)
    expect(missing).toEqual([])
    expect(drawn.length - seen.size).toBe(0)
    expect(drawn.at(-1)).toBe(59_999)
    // What the old page drew and what the snapshot redraws meet, unless the shell printed more
    // than the scrollback keeps while no page was attached: then the snapshot holds a full one.
    const meets = (drawn[0] ?? 0) <= (old.at(-1) ?? 0) + 1
    const fullScrollback = snapshot.history.split('\n').length >= TERMINAL.MAX_SCROLLBACK_LINES - 1
    expect({ meets, fullScrollback }).not.toEqual({ meets: false, fullScrollback: false })
  }, 120_000)
})
