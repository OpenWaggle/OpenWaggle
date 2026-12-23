import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import * as Effect from 'effect/Effect'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { createSourceControlToolExtension } from '../../source-control-tool-extension'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import { PULL_REQUEST_RESULT_LIMIT_BYTES } from '../pull-request-tool-result'
import {
  GITHUB_REPOSITORY,
  parsed,
  pullRequestToolsHarness,
} from './pull-request-tools.test-harness'

const CURRENT = {
  ok: true as const,
  changeRequest: {
    title: 'Fix',
    url: 'https://github.com/acme/app/pull/7',
    baseRef: 'main',
    headRef: 'fix',
    state: 'open' as const,
  },
}

describe('the pull request tools', () => {
  it('register nine deferred tools and leave their rule to source_control', () => {
    const { tools, rules } = pullRequestToolsHarness()

    expect([...tools.keys()]).toEqual([
      'pull_request_read',
      'pull_request_list',
      'pull_request_checks',
      'pull_request_create',
      'pull_request_update',
      'pull_request_respond',
      'pull_request_review',
      'pull_request_merge',
      'pull_request_watch',
    ])
    expect([...tools.values()].every((tool) => tool.exposure === 'deferred')).toBe(true)
    expect(rules).toEqual([])
  })

  it('are announced by the one source-control rule line', () => {
    const rules: string[] = []
    createSourceControlToolExtension({
      sessionId: 'session-1',
      workspaces: { getBound: () => Effect.succeed(null) },
    })(
      fromPartial<ExtensionAPI>({
        registerTool: () => undefined,
        on: (event: string, handler: (event: unknown) => unknown) => {
          if (event === 'before_agent_start') {
            handler({ systemPromptOptions: { promptGuidelines: rules, sections: {} } })
          }
        },
      }),
    )

    expect(rules).toHaveLength(1)
    expect(rules[0]).toContain('pull_request_*')
    expect(rules[0]).toContain('source_control')
  })

  it('refuses arguments outside the schema, naming the field', async () => {
    const { run } = pullRequestToolsHarness()

    const result = await run('pull_request_read', { number: 7, sections: ['everything'] })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('Invalid pull_request_read arguments')
  })
})

describe('pull_request_read', () => {
  it("reads the summary of the Session branch's request without asking", async () => {
    const { run, authorize, driver } = pullRequestToolsHarness({ current: CURRENT })

    const result = await run('pull_request_read', {})

    expect(result.isError).toBe(false)
    expect(parsed(result)).toMatchObject({
      request: 'acme/app#7',
      summary: { number: 7, headCommit: 'abc', merge: { allowed: true } },
    })
    expect(driver.detail).toHaveBeenCalledWith(
      expect.objectContaining({ repository: GITHUB_REPOSITORY, number: 7 }),
    )
    expect(authorize).not.toHaveBeenCalled()
  })

  it('passes the lookup failure through when the branch has no request', async () => {
    const { run } = pullRequestToolsHarness()

    const result = await run('pull_request_read', {})

    expect(result).toMatchObject({ isError: true, text: 'No pull request found for fix.' })
  })

  it('never guesses the provider of a host the settings do not know', async () => {
    const { run, driver } = pullRequestToolsHarness()

    const result = await run('pull_request_read', {
      url: 'https://git.acme.io/acme/app/pull/3',
    })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('does not know which provider runs git.acme.io')
    expect(driver.detail).not.toHaveBeenCalled()
  })

  // Regression: an agent's URL reached any host whose name held "github" or "gitlab", or whose
  // path nested an owner, because the resolver guesses those for a remote.
  it.each(['host-name', 'repository-path'] as const)(
    'never reaches a host whose provider is only a %s guess',
    async (remoteSource) => {
      const guessed = { ...GITHUB_REPOSITORY, host: 'github.evil.example' }
      const { run, driver } = pullRequestToolsHarness({
        resolveRemote: () => guessed,
        remoteSource,
      })

      const result = await run('pull_request_read', {
        url: 'https://github.evil.example/acme/app/pull/3',
      })

      expect(result.isError).toBe(true)
      expect(result.text).toContain('does not know which provider runs github.evil.example')
      expect(driver.detail).not.toHaveBeenCalled()
    },
  )

  it('reads a request on another host the settings know', async () => {
    const enterprise = { ...GITHUB_REPOSITORY, host: 'git.acme.io' }
    const { run, driver, backend } = pullRequestToolsHarness({ resolveRemote: () => enterprise })

    const result = await run('pull_request_read', { url: 'https://git.acme.io/acme/app/pull/3' })

    expect(result.isError).toBe(false)
    expect(backend.resolveRemoteRepository).toHaveBeenCalledWith(
      expect.any(String),
      'https://git.acme.io/acme/app.git',
    )
    expect(driver.detail).toHaveBeenCalledWith(
      expect.objectContaining({ repository: enterprise, number: 3 }),
    )
  })

  it('says in its place why a section the provider lacks was not read', async () => {
    const { run } = pullRequestToolsHarness()

    const result = await run('pull_request_read', { number: 7, sections: ['summary', 'threads'] })

    expect(parsed(result)).toMatchObject({
      summary: { number: 7 },
      threads: { code: 'unsupported' },
    })
  })

  it('reads conversation and threads in one activity read, unresolved threads first', async () => {
    const activity = vi.fn(async () =>
      ok({
        conversation: [
          {
            id: 'c1',
            kind: 'comment' as const,
            author: { login: 'ana' },
            body: 'Looks good',
            createdAt: 't1',
            editedAt: null,
            url: null,
          },
        ],
        reviewThreads: [
          {
            id: 't-done',
            path: 'a.ts',
            line: 1,
            side: 'right' as const,
            resolved: true,
            outdated: false,
            comments: [],
          },
          {
            id: 't-open',
            path: 'b.ts',
            line: 2,
            side: 'right' as const,
            resolved: false,
            outdated: false,
            comments: [
              {
                id: 'c2',
                kind: 'review-comment' as const,
                author: null,
                body: 'Rename this',
                createdAt: 't2',
                editedAt: null,
                url: null,
              },
            ],
          },
        ],
        timeline: [],
        truncated: false,
      }),
    )
    const { run } = pullRequestToolsHarness({
      driver: { activity },
      capabilities: { activity: true },
    })

    const result = await run('pull_request_read', {
      number: 7,
      sections: ['conversation', 'threads'],
    })

    expect(activity).toHaveBeenCalledTimes(1)
    expect(parsed(result)).toMatchObject({
      conversation: { comments: [{ id: 'c1', author: 'ana', body: 'Looks good' }] },
      threads: {
        threads: [
          { id: 't-open', resolved: false },
          { id: 't-done', resolved: true },
        ],
      },
    })
  })

  it('cuts a huge patch to stay under 32 KB and says so', async () => {
    const { run } = pullRequestToolsHarness({
      capabilities: { diff: true },
      driver: {
        diffFiles: async () => ok({ files: [], nextCursor: null }),
        filePatch: async () =>
          ok({ path: 'big.ts', patch: '+x\n'.repeat(40_000), truncated: false }),
      },
    })

    const result = await run('pull_request_read', { number: 7, sections: ['diff'], path: 'big.ts' })

    expect(new TextEncoder().encode(result.text).byteLength).toBeLessThanOrEqual(
      PULL_REQUEST_RESULT_LIMIT_BYTES,
    )
    expect(result.text).toContain('more characters cut')
  })
})

describe('pull_request_list', () => {
  it("lists the remote repository's open requests", async () => {
    const list = vi.fn(async () => ok({ items: [detail()], nextCursor: 'next' }))
    const { run } = pullRequestToolsHarness({ driver: { list } })

    const result = await run('pull_request_list', {})

    expect(parsed(result)).toMatchObject({
      repository: 'acme/app',
      state: 'open',
      requests: [{ number: 7, title: 'Fix' }],
      nextCursor: 'next',
    })
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ state: 'open', limit: 30 }))
  })

  it("lists the signed-in account's requests across the host where the driver can", async () => {
    const listInvolvingViewer = vi.fn(async () => ok({ items: [detail()], nextCursor: null }))
    const { run } = pullRequestToolsHarness({
      driver: { listInvolvingViewer },
      capabilities: { hostWideList: true },
    })

    const result = await run('pull_request_list', { involving: 'review-requested' })

    expect(parsed(result)).toMatchObject({
      host: 'github.com',
      requests: [{ repository: 'acme/app' }],
    })
    expect(listInvolvingViewer).toHaveBeenCalledWith(
      expect.objectContaining({
        involvement: 'review-requested',
        target: expect.objectContaining({ host: 'github.com' }),
      }),
    )
  })

  it('says the provider cannot list across the host when its driver cannot', async () => {
    const { run } = pullRequestToolsHarness()

    const result = await run('pull_request_list', { involving: 'authored' })

    expect(result).toMatchObject({ isError: true })
    expect(result.text).toContain('OpenWaggle cannot list change requests across the host')
  })
})

describe('pull_request_checks', () => {
  it('reads the tail of the failed logs with tokens removed', async () => {
    const checkLogs = vi.fn(async () =>
      ok([
        {
          checkId: 'c1',
          name: 'test',
          url: null,
          log: 'failed with ghp_abcdefghijklmnopqrstuvwxyz0123456789',
          truncated: false,
          detail: null,
        },
      ]),
    )
    const { run, authorize } = pullRequestToolsHarness({
      capabilities: { checks: true, checkLogs: true },
      driver: {
        checks: async () =>
          ok({
            headCommit: 'abc',
            state: 'failing' as const,
            checks: [
              { id: 'c1', name: 'test', status: 'failed' as const, url: null },
              { id: 'c2', name: 'lint', status: 'passed' as const, url: null },
            ],
          }),
        checkLogs,
      },
    })

    const result = await run('pull_request_checks', { number: 7, action: 'logs' })

    expect(checkLogs).toHaveBeenCalledWith(expect.anything(), { checkIds: ['c1'], tailLines: 80 })
    expect(result.text).not.toContain('ghp_abcdefghij')
    expect(authorize).not.toHaveBeenCalled()
  })
})
