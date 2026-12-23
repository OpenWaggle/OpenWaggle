import { Schema } from '@shared/schema'
import { describe, expect, it, vi } from 'vitest'
import { AUTH, fakeGithub, json, quotaHeaders, T0, TOKEN } from './github-api-fake-server'

const Viewer = Schema.Struct({ viewer: Schema.Struct({ login: Schema.String }) })
const Repository = Schema.Struct({
  repository: Schema.Struct({
    name: Schema.String,
    owner: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  }),
})
const QUERY = 'query Viewer { viewer { login } }'

describe('GitHub GraphQL', () => {
  it('posts the query with the token and returns decoded data', async () => {
    const { client, requests } = fakeGithub([() => json({ data: { viewer: { login: 'octo' } } })])
    const result = await client.graphql(AUTH, {
      query: QUERY,
      variables: { first: 10 },
      operationName: 'Viewer',
      schema: Viewer,
    })
    expect(result).toEqual({
      ok: true,
      value: { data: { viewer: { login: 'octo' } }, partialErrors: [], forbidden: null },
    })
    expect(requests[0]?.url).toBe('https://api.github.com/graphql')
    expect(requests[0]?.method).toBe('POST')
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(JSON.parse(requests[0]?.body ?? '')).toEqual({
      query: QUERY,
      variables: { first: 10 },
      operationName: 'Viewer',
    })
  })

  it('maps NOT_FOUND on HTTP 200 to not-found', async () => {
    const { client } = fakeGithub([
      () =>
        json({
          data: { repository: null },
          errors: [
            {
              type: 'NOT_FOUND',
              path: ['repository'],
              message: "Could not resolve to a Repository with the name 'acme/app'.",
            },
          ],
        }),
    ])
    const result = await client.graphql(AUTH, { query: 'query { repository }', schema: Repository })
    expect(result.ok ? null : result.failure).toMatchObject({
      kind: 'not-found',
      githubMessages: ["Could not resolve to a Repository with the name 'acme/app'."],
    })
  })

  it('returns partial data with the errors GitHub sent beside it', async () => {
    const { client } = fakeGithub([
      () =>
        json(
          {
            data: { repository: { name: 'app', owner: null } },
            errors: [
              {
                type: 'FORBIDDEN',
                path: ['repository', 'owner'],
                message: 'Resource protected by organization SAML enforcement.',
              },
            ],
          },
          { headers: { 'x-github-sso': 'partial-results; organizations=21955855' } },
        ),
    ])
    const result = await client.graphql(AUTH, { query: 'query { repository }', schema: Repository })
    expect(result).toMatchObject({
      ok: true,
      value: {
        data: { repository: { name: 'app', owner: null } },
        partialErrors: [{ type: 'FORBIDDEN', path: ['repository', 'owner'] }],
      },
    })
  })

  it('reports a top-level field withheld for SAML as the forbidden failure beside the data', async () => {
    const Nullable = Schema.Struct({
      repository: Schema.NullOr(Schema.Struct({ name: Schema.String })),
    })
    const { client } = fakeGithub([
      () =>
        json(
          {
            data: { repository: null },
            errors: [
              {
                type: 'FORBIDDEN',
                path: ['repository'],
                message: 'Resource protected by organization SAML enforcement.',
              },
            ],
          },
          { headers: { 'x-github-sso': 'required; url=https://github.com/orgs/acme/sso?x=1' } },
        ),
    ])
    const result = await client.graphql(AUTH, { query: 'query { repository }', schema: Nullable })
    expect(result).toMatchObject({
      ok: true,
      value: {
        data: { repository: null },
        forbidden: {
          kind: 'forbidden',
          reason: 'saml-sso',
          ssoUrl: 'https://github.com/orgs/acme/sso',
        },
      },
    })
  })

  it('names SAML single sign-on without the signed part of its URL', async () => {
    const { client } = fakeGithub([
      () =>
        json(
          {
            data: null,
            errors: [
              {
                type: 'FORBIDDEN',
                message:
                  'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.',
              },
            ],
          },
          {
            headers: {
              'x-github-sso':
                'required; url=https://github.com/orgs/acme/sso?authorization_request=SECRETREQUEST',
            },
          },
        ),
    ])
    const result = await client.graphql(AUTH, { query: QUERY, schema: Viewer })
    const failure = result.ok ? null : result.failure
    expect(failure).toMatchObject({
      kind: 'forbidden',
      reason: 'saml-sso',
      ssoUrl: 'https://github.com/orgs/acme/sso',
    })
    expect(failure?.message).toContain('SAML single sign-on')
    expect(JSON.stringify(failure)).not.toContain('SECRETREQUEST')
  })

  it('names a fine-grained token whose lifetime an organization refuses', async () => {
    const { client } = fakeGithub([
      () =>
        json({
          data: null,
          errors: [
            {
              type: 'FORBIDDEN',
              message:
                "The 'acme' organization forbids access via a fine-grained personal access tokens if the token's lifetime is greater than 366 days.",
            },
          ],
        }),
    ])
    const result = await client.graphql(AUTH, { query: QUERY, schema: Viewer })
    expect(result.ok ? null : result.failure).toMatchObject({
      kind: 'forbidden',
      reason: 'token-lifetime',
    })
  })

  it('maps RATE_LIMITED to rate-limited and holds the next request without sending it', async () => {
    const resetAt = T0 + 600_000
    const { client, requests } = fakeGithub([
      () =>
        json(
          {
            data: null,
            errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 1.' }],
          },
          { headers: quotaHeaders({ resource: 'graphql', limit: 5000, remaining: 0, resetAt }) },
        ),
    ])
    const first = await client.graphql(AUTH, { query: QUERY, schema: Viewer })
    expect(first.ok ? null : first.failure).toMatchObject({
      kind: 'rate-limited',
      resource: 'graphql',
      retryAt: resetAt,
    })
    const second = await client.graphql(AUTH, { query: QUERY, schema: Viewer })
    expect(second.ok ? null : second.failure).toMatchObject({
      kind: 'rate-limited',
      retryAt: resetAt,
    })
    expect(requests).toHaveLength(1)
  })

  it('reports a refused token and tells the caller so it can drop it', async () => {
    const onUnauthorized = vi.fn()
    const { client } = fakeGithub([() => json({ message: 'Bad credentials' }, { status: 401 })], {
      onUnauthorized,
    })
    const result = await client.graphql(
      { host: 'GitHub.com', token: TOKEN },
      { query: QUERY, schema: Viewer },
    )
    expect(result.ok ? null : result.failure.kind).toBe('unauthenticated')
    expect(onUnauthorized).toHaveBeenCalledWith('github.com', TOKEN)
  })

  it('reports data that does not match the query as invalid-response', async () => {
    const { client } = fakeGithub([
      () => json({ data: { viewer: { login: 7 } } }),
      () => new Response('<html>'),
    ])
    const mismatch = await client.graphql(AUTH, { query: QUERY, schema: Viewer })
    expect(mismatch.ok ? null : mismatch.failure.kind).toBe('invalid-response')
    const notJson = await client.graphql(AUTH, { query: QUERY, schema: Viewer })
    expect(notJson.ok ? null : notJson.failure).toMatchObject({
      kind: 'invalid-response',
      detail: 'the answer is not JSON.',
    })
  })
})
