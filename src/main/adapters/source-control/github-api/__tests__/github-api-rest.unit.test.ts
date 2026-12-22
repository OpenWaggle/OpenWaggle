import { Schema } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { AUTH, fakeGithub, json, quotaHeaders, T0, TOKEN } from './github-api-fake-server'

const Pull = Schema.Struct({ number: Schema.Number, title: Schema.String })
const LOG_URL =
  'https://productionresultssa1.blob.core.windows.net/actions-results/log.txt?sv=2025&sig=SIGNATURE'

describe('GitHub REST', () => {
  it('sends a GET under the REST base with the query and decodes the JSON body', async () => {
    const { client, requests } = fakeGithub([() => json({ number: 7, title: 'Fix' })])
    const result = await client.rest(
      { host: 'git.example.com', token: TOKEN },
      {
        path: '/repos/acme/app/pulls/7',
        query: { per_page: 100, state: undefined },
        schema: Pull,
      },
    )
    expect(result).toMatchObject({
      ok: true,
      value: { kind: 'data', data: { number: 7, title: 'Fix' }, notModified: false },
    })
    expect(requests[0]?.url).toBe(
      'https://git.example.com/api/v3/repos/acme/app/pulls/7?per_page=100',
    )
    expect(requests[0]?.headers.get('accept')).toBe('application/vnd.github+json')
    expect(requests[0]?.headers.get('x-github-api-version')).toBe('2022-11-28')
  })

  it('maps HTTP statuses to typed failures', async () => {
    const cases = [
      [json({ message: 'Bad credentials' }, { status: 401 }), 'unauthenticated'],
      [
        json({ message: 'Resource not accessible by personal access token' }, { status: 403 }),
        'forbidden',
      ],
      [json({ message: 'Not Found' }, { status: 404 }), 'not-found'],
      [
        json(
          { message: 'Validation Failed', errors: [{ field: 'base', code: 'invalid' }] },
          { status: 422 },
        ),
        'rejected',
      ],
      [new Response('bad gateway', { status: 502 }), 'server'],
    ] as const
    const { client } = fakeGithub(
      cases.map(
        ([response]) =>
          () =>
            response,
      ),
    )
    const kinds = []
    for (const _ of cases) {
      const result = await client.rest(AUTH, {
        method: 'POST',
        path: '/repos/acme/app/pulls',
        body: {},
        schema: Pull,
      })
      kinds.push(result.ok ? 'ok' : result.failure.kind)
    }
    expect(kinds).toEqual(cases.map(([, kind]) => kind))
  })

  it('answers a 304 with the cached body and the If-None-Match it sent', async () => {
    const { client, requests } = fakeGithub([
      () =>
        json(
          { number: 7, title: 'Fix' },
          { headers: { etag: 'W/"abc"', link: '<https://api.github.com/x?page=2>; rel="next"' } },
        ),
      () => new Response(null, { status: 304, headers: { etag: 'W/"abc"' } }),
    ])
    await client.rest(AUTH, { path: '/repos/acme/app/pulls/7', schema: Pull })
    const second = await client.rest(AUTH, { path: '/repos/acme/app/pulls/7', schema: Pull })
    expect(requests[1]?.headers.get('if-none-match')).toBe('W/"abc"')
    expect(second).toMatchObject({
      ok: true,
      value: {
        kind: 'data',
        status: 304,
        notModified: true,
        data: { number: 7 },
        etag: 'W/"abc"',
        link: expect.stringContaining('rel="next"'),
      },
    })
  })

  it('answers a 304 to the caller own ETag as not-modified when it holds no copy', async () => {
    const { client, requests } = fakeGithub([() => new Response(null, { status: 304 })])
    const result = await client.rest(AUTH, {
      path: '/repos/acme/app/pulls/7',
      etag: '"mine"',
      schema: Pull,
    })
    expect(requests[0]?.headers.get('if-none-match')).toBe('"mine"')
    expect(result).toEqual({ ok: true, value: { kind: 'not-modified', etag: '"mine"' } })
  })

  it('never sends the cached body of one token to another', async () => {
    const { client, requests } = fakeGithub([
      () => json({ number: 7, title: 'Fix' }, { headers: { etag: '"abc"' } }),
      () => json({ number: 7, title: 'Fix' }, { headers: { etag: '"abc"' } }),
    ])
    await client.rest(AUTH, { path: '/repos/acme/app/pulls/7', schema: Pull })
    await client.rest(
      { host: 'github.com', token: 'ghp_another000000000000000000000000000' },
      { path: '/repos/acme/app/pulls/7', schema: Pull },
    )
    expect(requests[1]?.headers.get('if-none-match')).toBeNull()
  })

  it('follows a log redirect to the storage host without the Authorization header', async () => {
    const { client, requests } = fakeGithub([
      () => new Response(null, { status: 302, headers: { location: LOG_URL } }),
      () => new Response('line 1\nline 2\n'),
    ])
    const result = await client.restText(AUTH, { path: '/repos/acme/app/actions/jobs/1/logs' })
    expect(result).toMatchObject({
      ok: true,
      value: { kind: 'data', data: 'line 1\nline 2\n', truncated: false },
    })
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(requests[1]?.url).toBe(LOG_URL)
    expect(requests[1]?.headers.get('authorization')).toBeNull()
  })

  it('keeps the same-origin redirect authenticated and refuses one to plain HTTP', async () => {
    const { client, requests } = fakeGithub([
      () => new Response(null, { status: 301, headers: { location: '/repositories/1/pulls/7' } }),
      () => json({ number: 7, title: 'Fix' }),
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://storage.example.com/log' },
        }),
    ])
    await client.rest(AUTH, { path: '/repos/acme/app/pulls/7', schema: Pull })
    expect(requests[1]?.url).toBe('https://api.github.com/repositories/1/pulls/7')
    expect(requests[1]?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    const insecure = await client.restText(AUTH, { path: '/repos/acme/app/actions/jobs/1/logs' })
    expect(insecure.ok ? null : insecure.failure.kind).toBe('invalid-response')
    expect(requests).toHaveLength(3)
  })

  it('reads only the tail of a long log', async () => {
    const log = Array.from({ length: 2000 }, (_, index) => `line ${index}`).join('\n')
    const { client } = fakeGithub([() => new Response(log)])
    const result = await client.restText(AUTH, {
      path: '/repos/acme/app/actions/jobs/1/logs',
      maxBytes: 64,
      tail: true,
    })
    const value = result.ok && result.value.kind === 'data' ? result.value : null
    expect(value?.truncated).toBe(true)
    expect(value?.data.endsWith('line 1999')).toBe(true)
    expect(new TextEncoder().encode(value?.data).byteLength).toBeLessThanOrEqual(64)
  })

  it('refuses a path that leaves the REST base before sending it', async () => {
    const { client, requests } = fakeGithub([])
    for (const path of ['//evil.example.com/x', 'repos', '/../../graphql']) {
      const result = await client.rest(
        { host: 'git.example.com', token: TOKEN },
        { path, schema: Pull },
      )
      expect(result.ok ? null : result.failure.kind).toBe('rejected')
    }
    expect(requests).toHaveLength(0)
  })

  it('refuses a path a URL would collapse on github.com, whose REST base has no path', async () => {
    const { client, requests } = fakeGithub([])
    for (const path of [
      '/repos/acme/app/contents/../../../../user/emails',
      '/repos/acme/app/issues/7/labels/..',
      '/repos/acme/app/issues/7/labels/.',
      '/repos/acme/app/issues/7/labels/%2E%2e',
      '/repos/acme//app/pulls',
    ]) {
      const result = await client.rest(AUTH, { method: 'DELETE', path, schema: Pull })
      expect(result.ok ? null : result.failure.kind).toBe('rejected')
    }
    expect(requests).toHaveLength(0)
  })

  it('leaves the token and signed URLs out of a failure built from a reply that echoes them', async () => {
    const { client } = fakeGithub([
      () =>
        json(
          { message: `Validation failed for token ${TOKEN} (Bearer ${TOKEN}) see ${LOG_URL}` },
          {
            status: 422,
            headers: quotaHeaders({
              resource: 'core',
              limit: 5000,
              remaining: 4000,
              resetAt: T0 + 60_000,
            }),
          },
        ),
    ])
    const result = await client.rest(AUTH, {
      method: 'PATCH',
      path: '/repos/acme/app/pulls/7',
      body: { title: 'x' },
      schema: Pull,
    })
    const text = JSON.stringify(result)
    expect(result.ok ? null : result.failure.kind).toBe('rejected')
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('SIGNATURE')
  })
})
