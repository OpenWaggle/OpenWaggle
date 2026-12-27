import { Schema } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { AUTH, fakeGithub, hangingReply, json, quotaHeaders, T0 } from './github-api-fake-server'

const Anything = Schema.Unknown
const PATH = '/repos/acme/app/pulls'

function dropped() {
  return () =>
    Promise.reject(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      }),
    )
}

describe('GitHub rate-limit budget', () => {
  it('stops background reads in the reserve while a click still goes through', async () => {
    const resetAt = T0 + 3_600_000
    const low = quotaHeaders({ resource: 'core', limit: 5000, remaining: 400, resetAt })
    const { client, requests } = fakeGithub([
      () => json([], { headers: low }),
      () => json([], { headers: low }),
    ])
    expect(client.admitsBackgroundRead(AUTH)).toBe(true)
    await client.rest(AUTH, { path: PATH, schema: Anything })
    expect(client.admitsBackgroundRead(AUTH)).toBe(false)
    expect(client.admitsBackgroundRead(AUTH, 'graphql')).toBe(true)
    const poll = await client.rest(AUTH, { path: PATH, schema: Anything, priority: 'background' })
    expect(poll.ok ? null : poll.failure).toMatchObject({
      kind: 'rate-limited',
      resource: 'core',
      retryAt: resetAt,
    })
    const click = await client.rest(AUTH, { path: PATH, schema: Anything })
    expect(click.ok).toBe(true)
    expect(requests).toHaveLength(2)
  })

  it('reads the GraphQL rateLimit field and admits background reads again after the reset', async () => {
    const resetAt = T0 + 60_000
    const { client, clock } = fakeGithub([
      () =>
        json({
          data: {
            rateLimit: {
              limit: 5000,
              remaining: 10,
              cost: 1,
              resetAt: new Date(resetAt).toISOString(),
            },
          },
        }),
    ])
    await client.graphql(AUTH, {
      query: 'query { rateLimit { limit remaining cost resetAt } }',
      schema: Anything,
    })
    expect(client.admitsBackgroundRead(AUTH, 'graphql')).toBe(false)
    clock.now = resetAt + 1
    expect(client.admitsBackgroundRead(AUTH, 'graphql')).toBe(true)
  })

  it('pauses every request to the host after a secondary rate limit, for retry-after', async () => {
    const { client, requests, clock } = fakeGithub([
      () =>
        json(
          { message: 'You have exceeded a secondary rate limit.' },
          { status: 403, headers: { 'retry-after': '30' } },
        ),
      () => json([]),
    ])
    const first = await client.rest(AUTH, { path: PATH, schema: Anything })
    expect(first.ok ? null : first.failure).toMatchObject({
      kind: 'secondary-rate-limit',
      retryAfterMs: 30_000,
      retryAt: T0 + 30_000,
    })
    expect(client.admitsBackgroundRead(AUTH)).toBe(false)
    const held = await client.graphql(AUTH, {
      query: 'query { viewer { login } }',
      schema: Anything,
    })
    expect(held.ok ? null : held.failure.kind).toBe('secondary-rate-limit')
    expect(requests).toHaveLength(1)
    clock.now = T0 + 30_001
    expect((await client.rest(AUTH, { path: PATH, schema: Anything })).ok).toBe(true)
  })

  // github-api-rate-limit.ts `retryAtFromRetryAfter` took any wait, so one answer held the host for good.
  it('pauses the host an hour at most, whatever retry-after asks', async () => {
    const { client } = fakeGithub([
      () =>
        json(
          { message: 'You have exceeded a secondary rate limit.' },
          { status: 403, headers: { 'retry-after': '31536000' } },
        ),
    ])
    const first = await client.rest(AUTH, { path: PATH, schema: Anything })
    expect(first.ok ? null : first.failure).toMatchObject({
      retryAfterMs: 3_600_000,
      retryAt: T0 + 3_600_000,
    })
  })
})

describe('GitHub transport', () => {
  it('times out a request that does not answer', async () => {
    const { client } = fakeGithub([hangingReply()], { timeoutMs: 20 })
    const result = await client.rest(AUTH, { path: PATH, schema: Anything })
    expect(result.ok ? null : result.failure).toMatchObject({ kind: 'timeout', timeoutMs: 20 })
  })

  it('stops a request when the caller aborts it', async () => {
    const { client } = fakeGithub([hangingReply()])
    const controller = new AbortController()
    const pending = client.rest(AUTH, { path: PATH, schema: Anything, signal: controller.signal })
    controller.abort()
    const result = await pending
    expect(result.ok ? null : result.failure.kind).toBe('aborted')
  })

  it('sends a read once more when the connection drops, and a mutation never', async () => {
    const { client, requests } = fakeGithub([dropped(), () => json([]), dropped(), dropped()])
    expect((await client.rest(AUTH, { path: PATH, schema: Anything })).ok).toBe(true)
    expect(requests).toHaveLength(2)
    const mutation = await client.graphql(AUTH, {
      query: 'mutation { closePullRequest(input: {}) { clientMutationId } }',
      schema: Anything,
    })
    expect(mutation.ok ? null : mutation.failure).toMatchObject({
      kind: 'network',
      message: 'Could not reach GitHub at github.com (ECONNRESET).',
    })
    expect(requests).toHaveLength(3)
  })

  it('repeats a GraphQL document only when its caller says it reads and it holds no mutation', async () => {
    const { client, requests } = fakeGithub([
      dropped(),
      () => json({ data: {} }),
      dropped(),
      dropped(),
    ])
    const read = await client.graphql(AUTH, {
      query: 'query Viewer { viewer { login } }',
      schema: Anything,
      repeatable: true,
    })
    expect(read.ok).toBe(true)
    expect(requests).toHaveLength(2)
    const unmarked = await client.graphql(AUTH, {
      query: 'query Viewer { viewer { login } }',
      schema: Anything,
    })
    expect(unmarked.ok ? null : unmarked.failure.kind).toBe('network')
    expect(requests).toHaveLength(3)
    const fragmentFirst = await client.graphql(AUTH, {
      query: `fragment Id on PullRequest { id }
        mutation Close { closePullRequest(input: { pullRequestId: "x" }) { pullRequest { ...Id } } }`,
      schema: Anything,
      repeatable: true,
    })
    expect(fragmentFirst.ok ? null : fragmentFirst.failure.kind).toBe('network')
    expect(requests).toHaveLength(4)
  })

  it('keeps at most the cap of requests in flight to one host', async () => {
    let inFlight = 0
    let peak = 0
    const reply = async () => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight--
      return json([])
    }
    const { client } = fakeGithub(
      Array.from({ length: 6 }, () => reply),
      { maxConcurrentPerHost: 2 },
    )
    const results = await Promise.all(
      Array.from({ length: 6 }, () => client.rest(AUTH, { path: PATH, schema: Anything })),
    )
    expect(results.every((result) => result.ok)).toBe(true)
    expect(peak).toBe(2)
  })
})
