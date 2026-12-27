import { describe, expect, it, vi } from 'vitest'
import { followSourceEvents, type SourceEventsTiming } from '../source-driver-events'
import {
  fakeCredentials,
  fakeSource,
  type FakeReply,
  HOST,
  json,
  pathOf,
  refusal,
  TARGET,
  TOKEN,
} from './source-fake-server'

/* Frames follow Source's API reference; a live stream was not opened. */

const encoder = new TextEncoder()

/** A stream the test writes frames into, and the request that opened it. */
function openStream() {
  let push: (text: string) => void = () => undefined
  let end: () => void = () => undefined
  const state = { cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(encoder.encode(text))
      end = () => controller.close()
    },
    cancel() {
      state.cancelled = true
    },
  })
  const reply: FakeReply = () =>
    new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  return { reply, state, push: (text: string) => push(text), end: () => end() }
}

/** Lets the subscription's promises run until `done` holds. */
async function until(done: () => boolean) {
  for (let turn = 0; turn < 200 && !done(); turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  expect(done()).toBe(true)
}

/** The test's clock, which a test moves on as Source's minute passes. */
const clock = { now: 0 }

function subscribe(replies: FakeReply[], silenceMs?: number, headersMs?: number) {
  const server = fakeSource(replies)
  const { credentialFor, asked } = fakeCredentials()
  const onUnauthorized = vi.fn()
  const waits: number[] = []
  const timing: SourceEventsTiming = {
    wait: async (ms) => {
      waits.push(ms)
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
    random: () => 1,
    ...(silenceMs === undefined ? {} : { silenceMs }),
    ...(headersMs === undefined ? {} : { headersMs }),
  }
  const onChange = vi.fn()
  const close = followSourceEvents(
    { fetch: server.fetch, credentialFor, onUnauthorized, now: () => clock.now },
    timing,
    TARGET,
    onChange,
  )
  return { ...server, asked, onUnauthorized, waits, onChange, close }
}

describe('TanStack Source live events', () => {
  it('reports each change, resumes after Source ends a stream, backs off after a drop, and closes', async () => {
    const first = openStream()
    const third = openStream()
    const events = subscribe([
      first.reply,
      () => Promise.reject(new TypeError('fetch failed')),
      third.reply,
    ])

    await until(() => events.requests.length === 1)
    expect(pathOf(events.requests[0])).toBe('/repos/acme/app/events?scope=pr&number=7')
    expect(events.requests[0]?.headers.get('accept')).toBe('text/event-stream')
    expect(events.requests[0]?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(events.requests[0]?.headers.has('last-event-id')).toBe(false)
    expect(events.asked).toEqual([{ host: HOST, repository: TARGET.repository, operation: 'read' }])

    first.push(
      ': ok\n\nid: 41\nevent: item\ndata: {"type":"item","kind":"pull","number":7,"state":"open"}\n\n',
    )
    first.push('id: 42\n\n')
    await until(() => events.onChange.mock.calls.length === 1)
    first.push('id: 43\r\nevent: checks\r\ndata: {}\r\n\r\n')
    await until(() => events.onChange.mock.calls.length === 2)
    // Source ends every stream after a minute: the next one resumes at once from the last id.
    clock.now += 60_000
    first.end()

    await until(() => events.requests.length === 3)
    expect(events.requests[1]?.headers.get('last-event-id')).toBe('43')
    expect(events.requests[2]?.headers.get('last-event-id')).toBe('43')
    // Only the dropped connection waited: 1 s, the first backoff, at full jitter.
    expect(events.waits).toEqual([1000])

    events.close()
    await until(() => events.requests[2]?.signal?.aborted === true && third.state.cancelled)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(events.onChange).toHaveBeenCalledTimes(2)
    expect(events.requests).toHaveLength(3)
  })

  it('reports a possible change after a reconnect that had no cursor to resume from', async () => {
    const first = openStream()
    const second = openStream()
    const events = subscribe([first.reply, second.reply])

    await until(() => events.requests.length === 1)
    first.push(': ok\n\n')
    first.end()
    await until(() => events.requests.length === 2)
    await until(() => events.onChange.mock.calls.length === 1)
    expect(events.waits).toEqual([1000])
    events.close()
  })

  // source-driver-events.ts counted a stream with one event as healthy at any age, and connected
  // again with no wait.
  it('waits a second after a stream that sent a frame and closed at once', async () => {
    const brief = openStream()
    const next = openStream()
    const events = subscribe([brief.reply, next.reply])

    await until(() => events.requests.length === 1)
    brief.push('id: 1\nevent: item\ndata: {}\n\n')
    await until(() => events.onChange.mock.calls.length === 1)
    brief.end()

    await until(() => events.requests.length === 2)
    expect(events.waits).toEqual([1000])
    events.close()
  })

  // source-driver-events.ts gave the stream's fetch no deadline for its headers.
  it('gives up on a host that sends no headers, and tries again after a backoff', async () => {
    const hanging: FakeReply = (request) =>
      new Promise<Response>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    const next = openStream()
    const events = subscribe([hanging, next.reply], undefined, 5)

    await until(() => events.requests.length === 2)
    expect(events.requests[0]?.signal?.aborted).toBe(true)
    expect(events.waits).toEqual([1000])
    events.close()
  })

  it('drops a silent stream and connects again', async () => {
    const silent = openStream()
    const next = openStream()
    const events = subscribe([silent.reply, next.reply], 5)

    await until(() => silent.state.cancelled)
    await until(() => events.requests.length === 2)
    events.close()
  })

  it('stops for good when Source refuses the token, and says so to the resolver', async () => {
    const events = subscribe([refusal(401, 'Bad credentials')])

    await until(() => events.onUnauthorized.mock.calls.length === 1)
    expect(events.onUnauthorized).toHaveBeenCalledWith(HOST, TOKEN)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(events.requests).toHaveLength(1)
    expect(events.waits).toEqual([])
  })

  it.each([403, 404, 406, 302])('stops for good on %i', async (status) => {
    const events = subscribe([refusal(status, 'No')])

    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(events.requests).toHaveLength(1)
    expect(events.onUnauthorized).not.toHaveBeenCalled()
  })

  // source-driver-events.ts waited for whatever a Retry-After asked, however long.
  it('waits an hour at most when a 429 asks for longer', async () => {
    const events = subscribe([refusal(429, 'Slow down', { 'retry-after': '86400' })])

    await until(() => events.waits.length === 1)
    expect(events.waits).toEqual([3_600_000])
    events.close()
  })

  it('waits as long as a 429 asks before it tries again', async () => {
    const events = subscribe([
      refusal(429, 'Slow down', { 'retry-after': '20' }),
      () => json({}, { status: 503 }),
    ])

    await until(() => events.waits.length === 2)
    // 20 s from Retry-After, then the second backoff: 2 s.
    expect(events.waits).toEqual([20_000, 2000])
    events.close()
  })
})
