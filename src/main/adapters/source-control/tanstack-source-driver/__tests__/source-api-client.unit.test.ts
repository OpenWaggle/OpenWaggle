import { Schema } from '@shared/schema'
import { describe, expect, it, vi } from 'vitest'
import { createSourceApiClient } from '../source-api-client'
import { ok, pagedSchema, readPages, withSource } from '../source-driver-context'
import {
  fakeCredentials,
  fakeSource,
  HOST,
  json,
  pathOf,
  refusal,
  reply,
  REPOSITORY,
  T0,
  TOKEN,
  type FakeReply,
} from './source-fake-server'

const User = Schema.Struct({ username: Schema.String })

function harness(replies: FakeReply[], credential: Parameters<typeof fakeCredentials>[0] = {}) {
  const server = fakeSource(replies)
  const onUnauthorized = vi.fn()
  const clock = { now: T0 }
  const options = {
    fetch: server.fetch,
    credentialFor: fakeCredentials(credential).credentialFor,
    onUnauthorized,
  }
  const client = createSourceApiClient({ ...options, now: () => clock.now })
  const readUser = (method: 'GET' | 'PUT' = 'GET') =>
    withSource(
      options,
      client,
      { host: HOST, repository: REPOSITORY, operation: 'read' },
      (session) => session.json({ method, path: '/user', schema: User }),
    )
  return { ...server, onUnauthorized, clock, client, options, readUser }
}

describe('TanStack Source API client', () => {
  it('sends the token as a Bearer header to the host API and stamps the account', async () => {
    const { requests, readUser } = harness([reply({ username: 'mona', email: 'x@example.com' })])

    const outcome = await readUser()

    expect(outcome).toEqual({ ok: true, value: { username: 'mona' }, account: 'mona' })
    expect(requests[0]?.url).toBe(`https://${HOST}/api/v1/user`)
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(requests[0]?.headers.get('accept')).toBe('application/json')
  })

  it('reports a 401 to onUnauthorized once, does not retry, and names the credential', async () => {
    const { requests, readUser, onUnauthorized } = harness([refusal(401, `bad ${TOKEN}`)], {
      source: 'settings',
    })

    const outcome = await readUser()

    expect(onUnauthorized).toHaveBeenCalledExactlyOnceWith(HOST, TOKEN)
    expect(requests).toHaveLength(1)
    expect(outcome).toMatchObject({ ok: false, code: 'not-authenticated' })
    expect(JSON.stringify(outcome)).toContain('token saved in Settings')
    expect(JSON.stringify(outcome)).not.toContain(TOKEN)
  })

  it.each([
    [403, 'forbidden'],
    [404, 'not-found'],
    [409, 'rejected'],
    [422, 'rejected'],
    [500, 'unknown'],
  ])('maps HTTP %i to %s with Source words, redacted', async (status, code) => {
    const { readUser } = harness([refusal(status, `No access for ${TOKEN}`)])

    const outcome = await readUser()

    expect(outcome).toMatchObject({ ok: false, code })
    expect(JSON.stringify(outcome)).not.toContain(TOKEN)
  })

  // Live, 27 Dec 2026: Source's refusal of an approval of one's own request ends without a full
  // stop, and the sign-in sentence the driver adds ran on from it in the window.
  it("ends Source's words with a full stop before the sentence that follows", async () => {
    const { readUser } = harness([
      refusal(422, 'You cannot approve or request changes on your own pull request'),
    ])

    const outcome = await readUser()

    expect(outcome).toMatchObject({
      ok: false,
      message: expect.stringContaining(
        'Source said: You cannot approve or request changes on your own pull request.',
      ),
    })
    expect(outcome).not.toMatchObject({ message: expect.stringContaining('request..') })
  })

  // source-api-failure.ts SENTENCE_END was /[.!?…]$/, so a full stop went after a closing quote
  // or bracket, a colon and an address.
  it.each([
    ['a closing quote', 'The branch is called "main?"', 'The branch is called "main?"'],
    ['a closing bracket', 'Refused (merge queue is on.)', 'Refused (merge queue is on.)'],
    ['a colon', 'These fields are invalid:', 'These fields are invalid:'],
    ['a semicolon', 'Try later;', 'Try later;'],
    ['an address', 'See https://source.example.dev/help', 'See https://source.example.dev/help'],
    ['no mark', 'Branch protected', 'Branch protected.'],
  ])("leaves Source's words as they are after %s", async (_case, said, shown) => {
    const { readUser } = harness([refusal(422, said)])

    const outcome = await readUser()

    expect(!outcome.ok && outcome.message).toContain(`Source said: ${shown} OpenWaggle`)
  })

  it('reads the wait of a 429 from retry-after and holds the next call until then', async () => {
    const { requests, readUser, clock } = harness([
      refusal(429, 'Slow down', { 'retry-after': '30' }),
      reply({ username: 'mona' }),
    ])

    expect(await readUser()).toMatchObject({ code: 'rate-limited', retryAt: T0 + 30_000 })
    expect(await readUser()).toMatchObject({ code: 'rate-limited', retryAt: T0 + 30_000 })
    expect(requests).toHaveLength(1)

    clock.now = T0 + 30_000
    expect(await readUser()).toMatchObject({ ok: true })
    expect(requests).toHaveLength(2)
  })

  it('reads the wait from Source text when no header names it', async () => {
    const { readUser } = harness([refusal(429, 'Too many requests. Try again in 2 minutes.')])

    expect(await readUser()).toMatchObject({ code: 'rate-limited', retryAt: T0 + 120_000 })
  })

  // source-api-failure.ts and github-api-rate-limit.ts took any wait, so one answer held the host for good.
  it.each([
    ['a header of a year', { 'retry-after': '31536000' }, 'Slow down'],
    ['a date in ten years', { 'retry-after': new Date(T0 + 3.15e11).toUTCString() }, 'Slow down'],
    ['text of 10000 minutes', {}, 'Try again in 10000 minutes.'],
  ])('waits an hour at most, for %s', async (_case, headers, text) => {
    const { readUser } = harness([refusal(429, text, headers)])

    expect(await readUser()).toMatchObject({ code: 'rate-limited', retryAt: T0 + 3_600_000 })
  })

  it('answers unknown for a dropped connection, after one more try of a read', async () => {
    const drop: FakeReply = () => Promise.reject(new TypeError('fetch failed'))
    const { requests, readUser } = harness([drop, drop])

    const outcome = await readUser()

    expect(requests).toHaveLength(2)
    expect(outcome).toMatchObject({ ok: false, code: 'unknown' })
    expect(JSON.stringify(outcome)).toContain('Could not reach TanStack Source')
  })

  it('sends a write once and says its outcome is unknown when the answer is lost', async () => {
    const drop: FakeReply = () => Promise.reject(new TypeError('fetch failed'))
    const { requests, readUser } = harness([drop])

    const outcome = await readUser('PUT')

    expect(requests).toHaveLength(1)
    expect(JSON.stringify(outcome)).toContain('The outcome is not known')
  })

  it('answers unknown for a reply that does not parse or does not match the route', async () => {
    const { readUser } = harness([
      () => new Response('<html>', { status: 200 }),
      reply({ name: 'mona' }),
    ])

    expect(await readUser()).toMatchObject({ ok: false, code: 'unknown' })
    expect(await readUser()).toMatchObject({ ok: false, code: 'unknown' })
  })

  it('drops the token on a redirect to another origin', async () => {
    const { requests, readUser } = harness([
      () => new Response(null, { status: 302, headers: { location: 'https://cdn.example.net/u' } }),
      reply({ username: 'mona' }),
    ])

    expect(await readUser()).toMatchObject({ ok: true })
    expect(requests[1]?.headers.get('authorization')).toBeNull()
  })

  it('refuses a host that is not a host name before sending anything', async () => {
    const { requests, client, options } = harness([])

    const outcome = await withSource(
      options,
      client,
      { host: 'evil.example/x?', repository: null, operation: 'read' },
      (session) => session.json({ path: '/user', schema: User }),
    )

    expect(outcome).toMatchObject({ ok: false, code: 'rejected' })
    expect(requests).toHaveLength(0)
  })

  it('passes a resolver failure through as it is', async () => {
    const { requests, client, options } = harness([])
    const failure = { ok: false, code: 'not-authenticated', message: 'Sign in with src.' } as const

    const outcome = await withSource(
      { ...options, credentialFor: async () => failure },
      client,
      { host: HOST, repository: REPOSITORY, operation: 'write' },
      async () => ok(null),
    )

    expect(outcome).toBe(failure)
    expect(requests).toHaveLength(0)
  })

  it('pages through next and ?cursor= and stops at maxPages', async () => {
    const { requests, client, options } = harness([
      reply({ items: [{ username: 'a' }], next: 'c1' }),
      reply({ items: [{ username: 'b' }], next: 'c2' }),
    ])

    const outcome = await withSource(
      options,
      client,
      { host: HOST, repository: REPOSITORY, operation: 'read' },
      (session) =>
        readPages(
          session,
          { path: '/things', query: { state: 'all' }, schema: pagedSchema(User) },
          { cursor: null, maxPages: 2, itemsOf: (page) => page.items },
        ),
    )

    expect(outcome).toMatchObject({
      ok: true,
      value: { items: [{ username: 'a' }, { username: 'b' }], next: 'c2' },
    })
    expect(requests.map(pathOf)).toEqual(['/things?state=all', '/things?state=all&cursor=c1'])
  })

  it('reads a JSON error body of any shape without failing on it', async () => {
    const { readUser } = harness([() => json([1, 2], { status: 422 })])

    expect(await readUser()).toMatchObject({ ok: false, code: 'rejected' })
  })
})
