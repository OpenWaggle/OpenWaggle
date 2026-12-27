import type {
  LinkedChangeRequest,
  SessionChangeRequestWatch,
} from '@shared/types/linked-change-request'
import { SessionId } from '@shared/types/brand'
import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import type { AgentChangeRequestWatches } from '../../../../services/source-control/found-change-request-listener'
import {
  GITHUB_REPOSITORY,
  parsed,
  pullRequestToolsHarness,
} from './pull-request-tools.test-harness'

const URL = 'https://github.com/acme/app/pull/7'
const IDENTITY = {
  url: URL,
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
  number: 7,
} as const
const WATCH = {
  until: 'closed',
  startedBy: 'agent-tool',
  startedAt: 1_000,
  checksRunning: true,
} as const
const LINK: LinkedChangeRequest = {
  sessionId: SessionId('session-1'),
  key: 'github.com/acme/app#7',
  identity: IDENTITY,
  source: 'agent-tool',
  linkedAt: 1_000,
  snapshot: null,
  watch: WATCH,
}

function watches(overrides: Partial<AgentChangeRequestWatches> = {}) {
  return {
    start: vi.fn<AgentChangeRequestWatches['start']>(async (_session, _url, until) => ({
      status: 'started',
      link: LINK,
      watch: { ...WATCH, until },
    })),
    stop: vi.fn<AgentChangeRequestWatches['stop']>(async () => ({ status: 'stopped' })),
    list: vi.fn<AgentChangeRequestWatches['list']>(async () => []),
    ...overrides,
  }
}

const withRequest = { detail: async () => ok(detail()) }

describe('pull_request_watch', () => {
  it('starts a watch of the named request until it closes, without asking the user', async () => {
    const host = watches()
    const { run, authorize } = pullRequestToolsHarness({ driver: withRequest, watches: host })

    const result = await run('pull_request_watch', { number: 7 })

    expect(parsed(result)).toMatchObject({
      request: 'acme/app#7',
      watching: true,
      until: 'closed',
      status: 'started',
    })
    expect(result.text).toContain('Finish your turn')
    expect(host.start).toHaveBeenCalledWith('session-1', URL, 'closed')
    expect(authorize).not.toHaveBeenCalled()
  })

  it('watches only the checks when asked to', async () => {
    const host = watches()
    const { run } = pullRequestToolsHarness({
      driver: withRequest,
      watches: host,
      resolveRemote: () => GITHUB_REPOSITORY,
    })

    const result = await run('pull_request_watch', { url: URL, until: 'checks' })

    expect(parsed(result)).toMatchObject({ until: 'checks' })
    expect(host.start).toHaveBeenCalledWith('session-1', URL, 'checks')
  })

  it('answers why the Host refused a watch, such as a request already merged', async () => {
    const host = watches({
      start: async () => ({
        status: 'refused',
        reason: 'finished',
        message: 'This change request is already merged, so there is nothing to watch.',
      }),
    })
    const { run } = pullRequestToolsHarness({ driver: withRequest, watches: host })

    const result = await run('pull_request_watch', { number: 7 })

    expect(result.isError).toBe(true)
    expect(result.text).toBe('This change request is already merged, so there is nothing to watch.')
  })

  it('refuses a request it has just read as merged, before the Host links it', async () => {
    const host = watches()
    const { run } = pullRequestToolsHarness({
      driver: { detail: async () => ok(detail({ state: 'merged' })) },
      watches: host,
    })

    const result = await run('pull_request_watch', { number: 7 })

    expect(result.isError).toBe(true)
    expect(result.text).toBe('acme/app#7 is already merged, so there is nothing to watch.')
    expect(host.start).not.toHaveBeenCalled()
  })

  it('starts nothing for a request the host does not have', async () => {
    const host = watches()
    const { run } = pullRequestToolsHarness({
      driver: {
        detail: async () => ({ ok: false, code: 'not-found', message: 'No pull request #9.' }),
      },
      watches: host,
    })

    const result = await run('pull_request_watch', { number: 9 })

    expect(result.isError).toBe(true)
    expect(result.text).toBe('No pull request #9.')
    expect(host.start).not.toHaveBeenCalled()
  })

  it('stops the watch of a request', async () => {
    const host = watches()
    const { run } = pullRequestToolsHarness({ driver: withRequest, watches: host })

    const result = await run('pull_request_watch', { number: 7, action: 'stop' })

    expect(parsed(result)).toEqual({
      request: 'acme/app#7',
      provider: 'github',
      watching: false,
      status: 'stopped',
    })
    expect(host.stop).toHaveBeenCalledWith('session-1', URL)
  })

  it("lists the Session's watches without naming a request", async () => {
    const watching: SessionChangeRequestWatch = {
      sessionId: SessionId('session-1'),
      key: LINK.key,
      identity: IDENTITY,
      watch: WATCH,
    }
    const host = watches({ list: async () => [watching] })
    const { run } = pullRequestToolsHarness({ watches: host })

    const result = await run('pull_request_watch', { action: 'list' })

    expect(parsed(result)).toEqual({
      provider: 'github',
      watches: [
        {
          request: 'acme/app#7',
          provider: 'github',
          url: URL,
          number: 7,
          until: 'closed',
          startedBy: 'agent-tool',
          startedAt: '1970-01-01T00:00:01.000Z',
          checksRunning: true,
        },
      ],
    })
  })

  it('says so where no watches run, instead of pretending one started', async () => {
    const { run } = pullRequestToolsHarness({ driver: withRequest })

    const result = await run('pull_request_watch', { number: 7 })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('not running in this process')
  })
})
