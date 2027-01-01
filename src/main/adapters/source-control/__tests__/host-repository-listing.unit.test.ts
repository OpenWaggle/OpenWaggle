import { describe, expect, it, vi } from 'vitest'
import { createGithubApiClient } from '../github-api/github-api-client'
import { createGithubChangeRequestDriver } from '../github-driver/github-change-request-driver'
import { createGitlabChangeRequests } from '../gitlab-driver/gitlab-change-request-driver'
import { createSourceApiClient } from '../tanstack-source-driver/source-api-client'
import { createTanstackSourceChangeRequestDriver } from '../tanstack-source-driver/tanstack-source-change-request-driver'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function glabResponse(body: unknown, status = 200) {
  return {
    stdout: `HTTP/2 ${String(status)}\r\ncontent-type: application/json\r\n\r\n${JSON.stringify(body)}`,
    stderr: '',
    code: 0,
    missing: false,
  }
}

function readQueryText(body: RequestInit['body'] | undefined) {
  if (typeof body !== 'string') return ''
  const parsed: unknown = JSON.parse(body)
  if (typeof parsed !== 'object' || parsed === null || !('query' in parsed)) return ''
  return typeof parsed.query === 'string' ? parsed.query : ''
}

describe('host repository listing drivers', () => {
  it('lists GitHub viewer and organization repositories and supports search', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const query = readQueryText(init?.body)
      if (query.includes('SearchRepositories')) {
        return jsonResponse({
          data: {
            search: {
              nodes: [
                {
                  __typename: 'Repository',
                  name: 'widgets-cli',
                  nameWithOwner: 'acme/widgets-cli',
                  owner: { login: 'acme' },
                  description: 'CLI tools',
                  isPrivate: true,
                  updatedAt: '2026-12-29T12:00:00Z',
                  defaultBranchRef: { name: 'main' },
                },
              ],
            },
          },
        })
      }
      return jsonResponse({
        data: {
          viewer: {
            login: 'mona',
            organizations: { nodes: [{ login: 'acme' }] },
            repositories: {
              pageInfo: { hasNextPage: true },
              nodes: [
                {
                  name: 'widgets',
                  nameWithOwner: 'acme/widgets',
                  owner: { login: 'acme' },
                  description: 'Core widgets',
                  isPrivate: false,
                  updatedAt: '2026-12-30T09:00:00Z',
                  defaultBranchRef: { name: 'main' },
                },
                {
                  name: 'notes',
                  nameWithOwner: 'mona/notes',
                  owner: { login: 'mona' },
                  description: null,
                  isPrivate: true,
                  updatedAt: '2026-12-28T09:00:00Z',
                  defaultBranchRef: { name: 'main' },
                },
              ],
            },
          },
        },
      })
    })

    const client = createGithubApiClient({ fetch: fetchMock, onUnauthorized: vi.fn() })
    const driver = createGithubChangeRequestDriver({
      client,
      credentialFor: async () => ({
        ok: true,
        token: 'ghp_test',
        account: 'mona',
        source: 'settings',
      }),
    })

    const all = await driver.listRepositories?.({
      target: { provider: 'github', host: 'github.com' },
      limit: 50,
    })
    expect(all).toEqual({
      ok: true,
      account: 'mona',
      value: [
        {
          owner: 'acme',
          repository: 'widgets',
          fullName: 'acme/widgets',
          description: 'Core widgets',
          isPrivate: false,
          defaultBranch: 'main',
          updatedAt: '2026-12-30T09:00:00Z',
          cloneUrl: 'https://github.com/acme/widgets.git',
        },
        {
          owner: 'mona',
          repository: 'notes',
          fullName: 'mona/notes',
          description: null,
          isPrivate: true,
          defaultBranch: 'main',
          updatedAt: '2026-12-28T09:00:00Z',
          cloneUrl: 'https://github.com/mona/notes.git',
        },
      ],
    })

    const searched = await driver.listRepositories?.({
      target: { provider: 'github', host: 'github.com' },
      query: 'widgets',
      limit: 50,
    })
    expect(searched?.ok).toBe(true)
    if (searched?.ok) {
      expect(searched.value.map((repo) => repo.fullName)).toEqual([
        'acme/widgets',
        'acme/widgets-cli',
      ])
    }
  })

  it('lists GitLab membership projects via glab api with search and nested groups', async () => {
    const glab = vi.fn(async (_args: readonly string[]) =>
      glabResponse([
        {
          path_with_namespace: 'acme/platform/widgets',
          path: 'widgets',
          description: 'Platform widgets',
          visibility: 'private',
          default_branch: 'main',
          last_activity_at: '2026-12-30T08:00:00Z',
        },
      ]),
    )
    const { driver } = createGitlabChangeRequests({ glab })

    const outcome = await driver.listRepositories?.({
      target: { provider: 'gitlab', host: 'gitlab.example.test' },
      query: 'widgets',
      limit: 25,
    })
    expect(outcome).toEqual({
      ok: true,
      value: [
        {
          owner: 'acme/platform',
          repository: 'widgets',
          fullName: 'acme/platform/widgets',
          description: 'Platform widgets',
          isPrivate: true,
          defaultBranch: 'main',
          updatedAt: '2026-12-30T08:00:00Z',
          cloneUrl: 'https://gitlab.example.test/acme/platform/widgets.git',
        },
      ],
    })
    const args = glab.mock.calls[0]?.[0] ?? []
    expect(args.join(' ')).toContain('projects?membership=true')
    expect(args.join(' ')).toContain('search=widgets')
  })

  it('lists TanStack Source own + org repos and searches via /api/v1/search/repos', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/v1/user')) {
        return jsonResponse({ username: 'mona', displayName: 'Mona' })
      }
      if (url.endsWith('/api/v1/user/orgs')) {
        return jsonResponse([{ name: 'acme', role: 'admin' }])
      }
      if (url.includes('/api/v1/repos?owner=mona')) {
        return jsonResponse([
          {
            owner: 'mona',
            name: 'sandbox',
            description: 'Personal sandbox',
            visibility: 'public',
            defaultBranch: 'main',
            pushedAt: 1_767_000_000_000,
            createdAt: 1_766_000_000_000,
          },
        ])
      }
      if (url.includes('/api/v1/repos?owner=acme')) {
        return jsonResponse([
          {
            owner: 'acme',
            name: 'widgets',
            description: 'Org widgets',
            visibility: 'private',
            defaultBranch: 'main',
            pushedAt: 1_767_100_000_000,
            createdAt: 1_766_000_000_000,
          },
        ])
      }
      if (url.includes('/api/v1/search/repos?q=widgets')) {
        return jsonResponse({
          items: [
            {
              owner: 'acme',
              name: 'widgets',
              description: 'Org widgets',
              visibility: 'private',
              pushedAt: 1_767_100_000_000,
              createdAt: 1_766_000_000_000,
            },
          ],
          next: null,
        })
      }
      return jsonResponse({ error: 'not found' }, 404)
    })

    const client = createSourceApiClient({ fetch: fetchMock, onUnauthorized: vi.fn() })
    const driver = createTanstackSourceChangeRequestDriver(
      {
        fetch: fetchMock,
        onUnauthorized: vi.fn(),
        credentialFor: async () => ({
          ok: true,
          token: 'src_test',
          account: 'mona',
          source: 'settings',
        }),
      },
      client,
    )

    const listed = await driver.listRepositories?.({
      target: { provider: 'tanstack-source', host: 'source.tanstack.com' },
    })
    expect(listed?.ok).toBe(true)
    if (listed?.ok) {
      expect(listed.value.map((repo) => repo.fullName)).toEqual(['acme/widgets', 'mona/sandbox'])
      expect(listed.value[0]?.cloneUrl).toBe('https://source.tanstack.com/@acme/widgets.git')
    }

    const searched = await driver.listRepositories?.({
      target: { provider: 'tanstack-source', host: 'source.tanstack.com' },
      query: 'widgets',
    })
    expect(searched?.ok).toBe(true)
    if (searched?.ok) {
      expect(searched.value.map((repo) => repo.fullName)).toEqual(['acme/widgets'])
    }
  })
})
