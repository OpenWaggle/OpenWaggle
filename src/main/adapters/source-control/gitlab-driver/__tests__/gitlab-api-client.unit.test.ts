import { Schema } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { parseIncluded } from '../gitlab-api-answer'
import { createGitlabApi, mergeRequestPath, restPages } from '../gitlab-api-client'
import {
  data,
  fakeGlab,
  GLAB_MISSING,
  HOST,
  http,
  ok,
  PROJECT,
  ranWithout,
  REPOSITORY,
} from './gitlab-driver-fixtures'

const NOW = 1_800_000_000_000
const Project = Schema.Struct({ id: Schema.Number, path_with_namespace: Schema.String })
const Rows = Schema.Array(Schema.Struct({ iid: Schema.Number }))

function api(replies: Parameters<typeof fakeGlab>[0]) {
  const fake = fakeGlab(replies)
  return { ...fake, api: createGitlabApi(fake.glab, HOST, () => NOW) }
}

describe('glab api calls', () => {
  it('names the host, asks for the headers and encodes a nested project path as one segment', async () => {
    const { api: gitlab, calls } = api([ok({ id: 1, path_with_namespace: 'acme/platform/app' })])
    const answer = await gitlab.rest(
      { path: mergeRequestPath(REPOSITORY, 7), query: { state: 'opened', labels: ['a b'] } },
      Project,
    )
    expect(answer).toMatchObject({ ok: true, value: { id: 1 } })
    expect(calls[0]?.args).toEqual([
      'api',
      '--hostname',
      HOST,
      '--include',
      '--method',
      'GET',
      `${PROJECT}/merge_requests/7?state=opened&labels%5B%5D=a%20b`,
    ])
    expect(calls[0]?.input).toBeUndefined()
  })

  it('sends a body on standard input, never on the command line', async () => {
    const { api: gitlab, calls } = api([http(201, { id: 1, path_with_namespace: 'x/y' })])
    await gitlab.rest(
      { method: 'POST', path: 'projects/1/notes', body: { body: 'hello' } },
      Project,
    )
    expect(calls[0]?.args).toContain('--input')
    expect(calls[0]?.args.join(' ')).not.toContain('hello')
    expect(calls[0]?.input).toBe('{"body":"hello"}')
  })

  it('sends a GraphQL document and its variables on standard input', async () => {
    const { api: gitlab, calls } = api([data({ currentUser: { username: 'mona' } })])
    const answer = await gitlab.graphql({
      query: 'query { currentUser { username } }',
      variables: { a: 1 },
      schema: Schema.Struct({ currentUser: Schema.Struct({ username: Schema.String }) }),
    })
    expect(answer).toMatchObject({ ok: true, value: { currentUser: { username: 'mona' } } })
    expect(calls[0]?.args).toEqual([
      'api',
      '--hostname',
      HOST,
      '--include',
      '--method',
      'POST',
      'graphql',
      '--input',
      '-',
      '--header',
      'Content-Type: application/json',
    ])
    expect(JSON.parse(calls[0]?.input ?? '')).toEqual({
      query: 'query { currentUser { username } }',
      variables: { a: 1 },
    })
  })

  it('reads the status, headers and body of --include output', () => {
    expect(parseIncluded('HTTP/2.0 200 OK\r\nX-Next-Page: 2\r\nX-Total: 9\r\n\r\n[1]')).toEqual({
      status: 200,
      headers: new Map([
        ['x-next-page', '2'],
        ['x-total', '9'],
      ]),
      body: '[1]',
    })
    expect(parseIncluded('{"no":"status"}')).toBeNull()
  })

  it('follows X-Next-Page across pages and stops at the cap', async () => {
    const { api: gitlab, calls } = api([
      ok([{ iid: 1 }], { 'X-Next-Page': '2', 'X-Total': '3' }),
      ok([{ iid: 2 }], { 'X-Next-Page': '3' }),
    ])
    const pages = await restPages(gitlab, { path: 'p', query: { per_page: 1 } }, Rows, 2)
    expect(pages).toEqual({ ok: true, items: [{ iid: 1 }, { iid: 2 }], complete: false })
    expect(calls.map((call) => call.args.at(-1))).toEqual([
      'p?per_page=1&page=1',
      'p?per_page=1&page=2',
    ])
  })

  it('reads the last page as the end of the list', async () => {
    const { api: gitlab } = api([ok([{ iid: 1 }], { 'X-Next-Page': '' })])
    const page = await gitlab.rest({ path: 'p' }, Rows)
    expect(page).toMatchObject({ ok: true, nextPage: null })
  })
})

/**
 * glab 1.135.0's stderr for a host that does not resolve, read 27 Dec 2026 against
 * h.example.invalid (padding kept): a padded ERROR banner, then the reason wrapped over two lines.
 */
const GLAB_NO_SUCH_HOST = `          \n   ERROR  \n          \n  Get "https://${HOST}/api/v4/projects/x%2Fy/merge_requests/1": dial tcp: lookup ${HOST}: no such \n  host.                                                                                                               \n\n`

describe('glab api failures', () => {
  const failures: [string, Parameters<typeof fakeGlab>[0][number], object][] = [
    [
      'glab missing',
      GLAB_MISSING,
      { code: 'cli-missing', attention: { kind: 'cli-missing', cli: 'glab', host: HOST } },
    ],
    [
      // A signed-out glab 1.135 does not refuse: it calls anonymously, and GitLab answers 401.
      'no sign-in',
      http(401, { message: '401 Unauthorized' }),
      { code: 'not-authenticated', attention: { kind: 'not-signed-in', provider: 'gitlab' } },
    ],
    ['403', http(403, { message: '403 Forbidden' }), { code: 'forbidden' }],
    [
      '404',
      http(404, { message: '404 Project Not Found' }),
      { code: 'not-found', message: '404 Project Not Found' },
    ],
    [
      '400',
      http(400, { message: '400 Bad request - Note {:line_code=>["can\'t be blank"]}' }),
      { code: 'rejected', message: '400 Bad request - Note {:line_code=>["can\'t be blank"]}' },
    ],
    ['405', http(405, { message: '405 Method Not Allowed' }), { code: 'rejected' }],
    [
      '406',
      http(406, { message: 'Branch cannot be merged' }),
      { code: 'rejected', message: 'Branch cannot be merged' },
    ],
    [
      '409',
      http(409, { message: 'SHA does not match HEAD of source branch' }),
      { code: 'rejected' },
    ],
    [
      '422',
      http(422, { message: { title: ['is too long'] } }),
      { code: 'rejected', message: 'title is too long' },
    ],
    [
      '429',
      http(429, { message: 'Retry later' }, { 'Retry-After': '30' }),
      { code: 'rate-limited', retryAt: NOW + 30_000 },
    ],
    ['500', http(500, { message: '500 Internal Server Error' }), { code: 'unknown' }],
    [
      'network',
      ranWithout(GLAB_NO_SUCH_HOST),
      {
        code: 'unknown',
        message: `glab api could not reach GitLab at ${HOST}: Get "https://${HOST}/api/v4/projects/x%2Fy/merge_requests/1": dial tcp: lookup ${HOST}: no such host.`,
      },
    ],
    ['unparseable', ok('<html>'), { code: 'unknown' }],
    ['unexpected shape', ok({ id: 'one' }), { code: 'unknown' }],
  ]

  it.each(failures)('maps %s to a contract failure', async (_name, reply, expected) => {
    const { api: gitlab } = api([reply])
    expect(await gitlab.rest({ path: 'p' }, Project)).toMatchObject({ ok: false, ...expected })
  })

  it('reads RateLimit-Reset as an epoch time when no Retry-After is sent', async () => {
    const { api: gitlab } = api([http(429, {}, { 'RateLimit-Reset': '1800000100' })])
    expect(await gitlab.rest({ path: 'p' }, Project)).toMatchObject({ retryAt: 1_800_000_100_000 })
  })

  it.each([
    ['Retry-After', { 'Retry-After': '86400' }],
    ['RateLimit-Reset', { 'RateLimit-Reset': String(Math.floor(NOW / 1000) + 86_400) }],
  ])('retryAtOf waits an hour at most when %s names a day', async (_name, headers) => {
    const { api: gitlab } = api([http(429, {}, headers)])
    expect(await gitlab.rest({ path: 'p' }, Project)).toMatchObject({ retryAt: NOW + 3_600_000 })
  })

  it('says a write GitLab refused with 400 was not applied', async () => {
    const { api: gitlab } = api([http(400, { message: '400 Bad request - title is missing' })])
    const failure = await gitlab.rest({ method: 'POST', path: 'p', body: {} }, Project)
    expect(failure.ok ? '' : failure.message).not.toContain('outcome is not known')
  })

  it('says a write whose answer was lost may have been applied', async () => {
    const { api: gitlab } = api([ranWithout('connection reset by peer')])
    const failure = await gitlab.rest({ method: 'POST', path: 'p', body: {} }, Project)
    expect(failure).toMatchObject({ ok: false, code: 'unknown' })
    expect(failure.ok ? '' : failure.message).toContain('outcome is not known')
  })

  it('fails a GraphQL answer that carries errors', async () => {
    const { api: gitlab } = api([
      ok({ errors: [{ message: "Field 'list' doesn't accept argument 'includeAssigned'" }] }),
      ok({
        errors: [
          {
            message:
              "The resource that you are attempting to access does not exist or you don't have permission to perform this action",
          },
        ],
        data: null,
      }),
    ])
    const schema = Schema.Unknown
    expect(await gitlab.graphql({ query: 'q', variables: {}, schema })).toMatchObject({
      code: 'unknown',
    })
    expect(await gitlab.graphql({ query: 'm', variables: {}, schema }, true)).toMatchObject({
      code: 'forbidden',
    })
  })
})
