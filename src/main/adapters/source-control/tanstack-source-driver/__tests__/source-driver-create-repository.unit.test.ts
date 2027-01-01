import { describe, expect, it } from 'vitest'
import { createSourceApiClient } from '../source-api-client'
import { createTanstackSourceChangeRequestDriver } from '../tanstack-source-change-request-driver'
import {
  bodyOf,
  fakeCredentials,
  fakeSource,
  type FakeReply,
  HOST,
  json,
  pathOf,
  refusal,
  reply,
} from './source-fake-server'

const HOST_TARGET = { provider: 'tanstack-source' as const, host: HOST }

function sourceDriver(replies: FakeReply[]) {
  const { fetch, requests } = fakeSource([...replies])
  const { credentialFor, asked } = fakeCredentials()
  const client = createSourceApiClient({ fetch, onUnauthorized: () => undefined })
  const driver = createTanstackSourceChangeRequestDriver(
    { fetch, credentialFor, onUnauthorized: () => undefined },
    client,
  )
  return { driver, requests, asked }
}

describe('TanStack Source driver createRepository', () => {
  it('lists personal account and organizations from /user and /user/orgs', async () => {
    const { driver, requests, asked } = sourceDriver([
      reply({ username: 'mona', displayName: 'Mona Source' }),
      reply([
        { name: 'zeta', role: 'owner' },
        { name: 'acme', role: 'member' },
      ]),
    ])

    const outcome = await driver.listRepositoryOwners?.(HOST_TARGET)

    expect(outcome).toEqual({
      ok: true,
      account: 'mona',
      value: [
        { login: 'mona', label: 'mona (Mona Source)', kind: 'personal' },
        { login: 'acme', label: 'acme', kind: 'organization' },
        { login: 'zeta', label: 'zeta', kind: 'organization' },
      ],
    })
    expect(requests.map(pathOf)).toEqual(['/user', '/user/orgs'])
    expect(asked.every((entry) => entry.operation === 'write')).toBe(true)
  })

  it('creates a personal private repository via POST /repos without owner field', async () => {
    const { driver, requests } = sourceDriver([
      () =>
        json(
          {
            owner: 'mona',
            name: 'widgets',
            description: 'Small widgets',
            visibility: 'private',
            defaultBranch: 'main',
            cloneUrl: `https://${HOST}/@mona/widgets.git`,
            htmlUrl: `https://${HOST}/@mona/widgets`,
            pushedAt: null,
            createdAt: 1_700_000_000_000,
            parent: null,
          },
          { status: 201 },
        ),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'mona',
      ownerKind: 'personal',
      name: 'widgets',
      visibility: 'private',
      description: 'Small widgets',
    })

    expect(outcome).toEqual({
      ok: true,
      account: 'mona',
      value: {
        repository: {
          provider: 'tanstack-source',
          host: HOST,
          owner: 'mona',
          repository: 'widgets',
        },
        cloneUrl: `https://${HOST}/@mona/widgets.git`,
        webUrl: `https://${HOST}/@mona/widgets`,
        visibility: 'private',
      },
    })
    expect(requests[0]?.method).toBe('POST')
    expect(pathOf(requests[0])).toBe('/repos')
    expect(bodyOf(requests[0])).toEqual({
      name: 'widgets',
      visibility: 'private',
      description: 'Small widgets',
    })
  })

  it('creates an organization public repository via POST /repos with owner field', async () => {
    const { driver, requests } = sourceDriver([
      () =>
        json(
          {
            owner: 'acme',
            name: 'widgets',
            description: '',
            visibility: 'public',
            defaultBranch: 'main',
            cloneUrl: `https://${HOST}/@acme/widgets.git`,
            htmlUrl: `https://${HOST}/@acme/widgets`,
            pushedAt: null,
            createdAt: 1_700_000_000_000,
            parent: null,
          },
          { status: 201 },
        ),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'acme',
      ownerKind: 'organization',
      name: 'widgets',
      visibility: 'public',
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        repository: {
          provider: 'tanstack-source',
          host: HOST,
          owner: 'acme',
          repository: 'widgets',
        },
        visibility: 'public',
      },
    })
    expect(bodyOf(requests[0])).toEqual({
      owner: 'acme',
      name: 'widgets',
      visibility: 'public',
    })
  })

  it.each([
    [
      'name already exists',
      refusal(409, 'Repository acme/widgets already exists'),
      'rejected',
      /already exists/iu,
    ],
    [
      'forbidden',
      refusal(403, 'You do not have permission to create repositories in acme'),
      'forbidden',
      /permission/iu,
    ],
    [
      'network failure',
      () => Promise.reject(new Error('network down')),
      'unknown',
      /could not reach|outcome is not known/iu,
    ],
  ] as const)('surfaces %s cleanly', async (_label, response, expectedCode, expectedMessage) => {
    const { driver } = sourceDriver([response])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'acme',
      ownerKind: 'organization',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({
      ok: false,
      code: expectedCode,
      message: expect.stringMatching(expectedMessage),
    })
  })

  it('refuses an owner kind the provider does not have without calling the host', async () => {
    const { driver, requests } = sourceDriver([])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'acme',
      ownerKind: 'group',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({
      ok: false,
      code: 'invalid-target',
      message: expect.stringContaining('TanStack Source has no group owners'),
    })
    expect(requests).toHaveLength(0)
  })
})
