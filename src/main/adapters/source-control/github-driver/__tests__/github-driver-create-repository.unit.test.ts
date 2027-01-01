import { describe, expect, it } from 'vitest'
import { json } from '../../github-api/__tests__/github-api-fake-server'
import { githubDriver } from './github-driver-fixtures'

const HOST_TARGET = { provider: 'github' as const, host: 'github.com' }

function sentBody(request: { readonly body: string | null } | undefined) {
  return JSON.parse(request?.body ?? '{}')
}

describe('GitHub driver createRepository', () => {
  it('lists personal account and sorted organizations using the write credential', async () => {
    const { driver, requests, asked } = githubDriver([
      () => json({ login: 'mona', name: 'Mona Octocat' }),
      () => json([{ login: 'zeta' }, { login: 'acme' }]),
    ])

    const outcome = await driver.listRepositoryOwners?.(HOST_TARGET)

    expect(outcome).toEqual({
      ok: true,
      account: 'octo',
      value: [
        { login: 'mona', label: 'mona (Mona Octocat)', kind: 'personal' },
        { login: 'acme', label: 'acme', kind: 'organization' },
        { login: 'zeta', label: 'zeta', kind: 'organization' },
      ],
    })
    expect(requests.map((entry) => entry.url)).toEqual([
      'https://api.github.com/user',
      'https://api.github.com/user/orgs?per_page=100',
    ])
    expect(asked.every((entry) => entry.operation === 'write')).toBe(true)
  })

  it('keeps personal account when org listing is forbidden for the token', async () => {
    const { driver } = githubDriver([
      () => json({ login: 'mona', name: null }),
      () => json({ message: 'Resource not accessible by personal access token' }, { status: 403 }),
    ])

    const outcome = await driver.listRepositoryOwners?.(HOST_TARGET)

    expect(outcome).toEqual({
      ok: true,
      account: 'octo',
      value: [{ login: 'mona', label: 'mona', kind: 'personal' }],
    })
  })

  it('creates a private personal repository via POST /user/repos', async () => {
    const { driver, requests } = githubDriver([
      () =>
        json(
          {
            name: 'widgets',
            owner: { login: 'mona' },
            html_url: 'https://github.com/mona/widgets',
            clone_url: 'https://github.com/mona/widgets.git',
            private: true,
          },
          { status: 201 },
        ),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'mona',
      ownerKind: 'personal',
      name: 'widgets',
      visibility: 'private',
      description: 'Local tools',
    })

    expect(outcome).toEqual({
      ok: true,
      account: 'octo',
      value: {
        repository: {
          provider: 'github',
          host: 'github.com',
          owner: 'mona',
          repository: 'widgets',
        },
        cloneUrl: 'https://github.com/mona/widgets.git',
        webUrl: 'https://github.com/mona/widgets',
        visibility: 'private',
      },
    })
    expect(requests[0]).toMatchObject({ method: 'POST', url: 'https://api.github.com/user/repos' })
    expect(sentBody(requests[0])).toEqual({
      name: 'widgets',
      private: true,
      description: 'Local tools',
    })
  })

  it('creates a public organization repository via POST /orgs/{org}/repos', async () => {
    const { driver, requests } = githubDriver([
      () =>
        json(
          {
            name: 'widgets',
            owner: { login: 'acme' },
            html_url: 'https://github.com/acme/widgets',
            clone_url: 'https://github.com/acme/widgets.git',
            private: false,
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
          provider: 'github',
          host: 'github.com',
          owner: 'acme',
          repository: 'widgets',
        },
        visibility: 'public',
      },
    })
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.github.com/orgs/acme/repos',
    })
    expect(sentBody(requests[0])).toEqual({ name: 'widgets', private: false })
  })

  it.each([
    [
      'name already exists',
      () =>
        json(
          {
            message: 'Repository creation failed.',
            errors: [{ message: 'name already exists on this account' }],
          },
          { status: 422 },
        ),
      'rejected',
      /already exists/iu,
    ],
    [
      'forbidden under organization',
      () => json({ message: 'Must have admin rights to Repository.' }, { status: 403 }),
      'forbidden',
      /admin rights/iu,
    ],
    [
      'network failure',
      () => Promise.reject(new Error('ECONNRESET')),
      'unknown',
      /could not reach|outcome is not known/iu,
    ],
  ] as const)('surfaces %s cleanly', async (_label, reply, expectedCode, expectedMessage) => {
    const { driver } = githubDriver([reply])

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
    const { driver, requests } = githubDriver([])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'acme',
      ownerKind: 'group',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({
      ok: false,
      code: 'invalid-target',
      message: expect.stringContaining('GitHub has no group owners'),
    })
    expect(requests).toHaveLength(0)
  })

  it("reads GitHub's refusal of a taken name as sentences, then names the token it used", async () => {
    const { driver } = githubDriver(
      [
        () =>
          json(
            {
              message: 'Repository creation failed.',
              errors: [{ message: 'name already exists on this account' }],
            },
            { status: 422 },
          ),
      ],
      { source: 'settings' },
    )

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'mona',
      ownerKind: 'personal',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({
      ok: false,
      code: 'rejected',
      message:
        'GitHub at github.com refused the request (HTTP 422). GitHub said: Repository creation failed. name already exists on this account. OpenWaggle used the token saved in Settings for github.com (account octo).',
    })
  })

  it('keeps a question mark and puts no full stop after it', async () => {
    const { driver } = githubDriver([
      () => json({ message: 'Are you sure?', errors: [{ message: 'try again' }] }, { status: 422 }),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'mona',
      ownerKind: 'personal',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({
      ok: false,
      message: expect.stringContaining('GitHub said: Are you sure? try again.'),
    })
  })
})
