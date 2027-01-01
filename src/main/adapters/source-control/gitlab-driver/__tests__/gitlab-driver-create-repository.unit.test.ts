import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  bodyOf,
  fakeGlab,
  type GlabReply,
  HOST,
  http,
  methodOf,
  pathOf,
} from './gitlab-driver-fixtures'

const HOST_TARGET = { provider: 'gitlab' as const, host: HOST }

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

describe('GitLab driver createRepository', () => {
  it('lists personal namespace and developer+ groups through glab api', async () => {
    const { driver, calls } = gitlab([
      http(200, { username: 'mona', name: 'Mona Developer' }),
      http(200, [
        { id: 42, full_path: 'acme/platform', name: 'Platform' },
        { id: 12, full_path: 'acme', name: 'Acme' },
      ]),
    ])

    const outcome = await driver.listRepositoryOwners?.(HOST_TARGET)

    expect(outcome).toEqual({
      ok: true,
      value: [
        { login: 'mona', label: 'mona (Mona Developer)', kind: 'personal' },
        { login: 'acme', label: 'acme', kind: 'group', namespaceId: 12 },
        { login: 'acme/platform', label: 'acme/platform', kind: 'group', namespaceId: 42 },
      ],
    })
    expect(pathOf(calls[0])).toBe('user')
    expect(pathOf(calls[1])).toBe('groups?min_access_level=30&per_page=100')
  })

  it('creates a project in a group with namespace_id and visibility', async () => {
    const { driver, calls } = gitlab([
      http(201, {
        path: 'widgets',
        path_with_namespace: 'acme/platform/widgets',
        web_url: `https://${HOST}/acme/platform/widgets`,
        http_url_to_repo: `https://${HOST}/acme/platform/widgets.git`,
        visibility: 'private',
      }),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'acme/platform',
      ownerKind: 'group',
      namespaceId: 42,
      name: 'widgets',
      visibility: 'private',
      description: 'Core widgets',
    })

    expect(outcome).toEqual({
      ok: true,
      value: {
        repository: {
          provider: 'gitlab',
          host: HOST,
          owner: 'acme/platform',
          repository: 'widgets',
        },
        cloneUrl: `https://${HOST}/acme/platform/widgets.git`,
        webUrl: `https://${HOST}/acme/platform/widgets`,
        visibility: 'private',
      },
    })
    expect(methodOf(calls[0])).toBe('POST')
    expect(pathOf(calls[0])).toBe('projects')
    expect(bodyOf(calls[0])).toEqual({
      name: 'widgets',
      path: 'widgets',
      visibility: 'private',
      namespace_id: 42,
      description: 'Core widgets',
    })
  })

  it('creates a personal public project without namespace_id', async () => {
    const { driver, calls } = gitlab([
      http(201, {
        path: 'widgets',
        path_with_namespace: 'mona/widgets',
        web_url: `https://${HOST}/mona/widgets`,
        http_url_to_repo: `https://${HOST}/mona/widgets.git`,
        visibility: 'public',
      }),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'mona',
      ownerKind: 'personal',
      name: 'widgets',
      visibility: 'public',
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        repository: { provider: 'gitlab', host: HOST, owner: 'mona', repository: 'widgets' },
        visibility: 'public',
      },
    })
    expect(bodyOf(calls[0])).toEqual({
      name: 'widgets',
      path: 'widgets',
      visibility: 'public',
    })
  })

  it('reports what GitLab applied: internal is not private', async () => {
    const { driver } = gitlab([
      http(201, {
        path: 'widgets',
        path_with_namespace: 'mona/widgets',
        web_url: `https://${HOST}/mona/widgets`,
        http_url_to_repo: `https://${HOST}/mona/widgets.git`,
        visibility: 'internal',
      }),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'mona',
      ownerKind: 'personal',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({ ok: true, value: { visibility: 'internal' } })
  })

  it('keeps a created project when GitLab answers with a URL OpenWaggle cannot use', async () => {
    const { driver } = gitlab([
      http(201, {
        path: 'widgets',
        path_with_namespace: 'mona/widgets',
        web_url: `https://${HOST}/mona/widgets`,
        http_url_to_repo: 'git@gitlab.example.test:mona/widgets.git',
        visibility: 'private',
      }),
    ])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'mona',
      ownerKind: 'personal',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: { cloneUrl: null, webUrl: `https://${HOST}/mona/widgets` },
    })
  })

  it.each([
    [
      'name already taken',
      [
        http(400, {
          message: { name: ['has already been taken'], path: ['has already been taken'] },
        }),
      ],
      'rejected',
      /already been taken/iu,
    ],
    [
      'forbidden in group',
      [
        http(403, {
          message: '403 Forbidden - You are not allowed to create projects in this group',
        }),
      ],
      'forbidden',
      /not allowed/iu,
    ],
    [
      'glab network error',
      [{ stdout: '', stderr: 'glab: dial tcp: no such host', code: 1, missing: false }],
      'unknown',
      /could not reach/iu,
    ],
  ] as const)('surfaces %s cleanly', async (_label, replies, expectedCode, expectedMessage) => {
    const { driver } = gitlab(replies)

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'acme',
      ownerKind: 'group',
      namespaceId: 12,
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
    const { driver, calls } = gitlab([])

    const outcome = await driver.createRepository?.(HOST_TARGET, {
      owner: 'acme',
      ownerKind: 'organization',
      name: 'widgets',
      visibility: 'private',
    })

    expect(outcome).toMatchObject({
      ok: false,
      code: 'invalid-target',
      message: expect.stringContaining('GitLab has no organization owners'),
    })
    expect(calls).toHaveLength(0)
  })
})
