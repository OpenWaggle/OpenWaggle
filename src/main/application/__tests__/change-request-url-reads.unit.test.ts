import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { HostUiLinkedChangeRequestChannel } from '@shared/types/host-ui-revision-41'
import type { ChangeRequestSectionName } from '@shared/types/linked-change-request'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import type { LinkedIssueRepository } from '../../ports/linked-issue-repository'
import type { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import { configureChangeRequestDrivers } from '../../services/source-control/change-request-service-runtime'
import { configureSourceControlSettingsAccess } from '../../services/source-control/source-control-runtime'
import {
  fakeDriver,
  ok,
  REPOSITORY,
} from '../../services/source-control/__tests__/change-request-service-fixtures'
import { dispatchHostUiLinkedChangeRequestOperation } from '../host-ui-linked-change-request-dispatcher'
import { runLinks, useLinkDatabase } from './linked-change-requests.test-support'

const URL = 'https://github.com/acme/app/pull/7'

const CHECKS: ChangeRequestChecks = {
  headCommit: 'abc',
  state: 'pending',
  checks: [
    {
      id: 'c1',
      name: 'test',
      status: 'pending',
      url: 'https://ci.example/1',
      required: true,
      startedAt: '2026-12-01T10:00:00Z',
    },
  ],
}

const ACTIVITY: ChangeRequestActivity = {
  conversation: [
    {
      id: 'k1',
      kind: 'comment',
      author: { login: 'reviewer' },
      body: 'Looks good',
      createdAt: '2026-12-01T10:00:00Z',
      editedAt: null,
      url: null,
    },
  ],
  reviewThreads: [],
  timeline: [],
  truncated: true,
}

function dispatch(channel: HostUiLinkedChangeRequestChannel, args: readonly unknown[]) {
  const operation: Effect.Effect<
    unknown,
    unknown,
    LinkedChangeRequestRepository | LinkedIssueRepository | ChangeRequestWatchRepository
  > = dispatchHostUiLinkedChangeRequestOperation(channel, args)
  return runLinks(operation)
}

/** The outcome `change-request:read` answers for one section, after checking it names it. */
async function read(url: string, section: ChangeRequestSectionName = 'checks') {
  const answer = await dispatch('change-request:read', [{ url }, section])
  expect(answer).toMatchObject({ section })
  return answer !== null && typeof answer === 'object' && 'outcome' in answer
    ? answer.outcome
    : answer
}

function readsDriver(overrides: Partial<ChangeRequestDriver> = {}) {
  return fakeDriver(
    {
      checks: vi.fn(async () => ok(CHECKS)),
      activity: vi.fn(async () => ok(ACTIVITY)),
      ...overrides,
    },
    { checks: true, activity: true },
  )
}

afterEach(() => {
  configureChangeRequestDrivers(null)
  configureSourceControlSettingsAccess(null)
})

describe("A window's reads of one change request by its URL", () => {
  useLinkDatabase()

  it.each([
    ['checks', 'checks', CHECKS],
    ['conversation', 'activity', ACTIVITY],
  ] as const)('reads the %s through the service', async (section, method, value) => {
    const driver = readsDriver()
    configureChangeRequestDrivers([driver])

    const first = await read(`${URL}/checks`, section)
    const second = await read(URL, section)

    expect(first).toEqual({ ok: true, value })
    expect(second).toEqual(first)
    // The second read came from the service's cache, which the agent's tools share.
    expect(driver[method]).toHaveBeenCalledOnce()
    expect(driver[method]).toHaveBeenCalledWith({ repository: REPOSITORY, number: 7 })
  })

  it.each([
    [
      'a driver without the read',
      fakeDriver(),
      { code: 'unsupported', message: 'OpenWaggle cannot read checks on github.com.' },
    ],
    [
      'no sign-in',
      readsDriver({
        checks: vi.fn(async () => ({
          ok: false as const,
          code: 'not-authenticated' as const,
          message: 'Sign in to github.com.',
        })),
      }),
      { code: 'not-authenticated', message: 'Sign in to github.com.' },
    ],
    [
      'a rate limit',
      readsDriver({
        checks: vi.fn(async () => ({
          ok: false as const,
          code: 'rate-limited' as const,
          message: 'GitHub asked to wait.',
          retryAt: 5,
        })),
      }),
      { code: 'rate-limited', retryAt: 5 },
    ],
  ])('answers the failure of %s for the window to show', async (_case, driver, failure) => {
    configureChangeRequestDrivers([driver], { ttlMs: 0 })

    expect(await read(URL)).toMatchObject({
      ok: false,
      ...failure,
    })
  })

  it.each([
    ['text that is not a request', 'pull 7', { code: 'invalid-target' }],
    [
      'a TanStack Source request, which has no driver yet',
      'https://source.tanstack.com/@o/r/pull/7',
      {
        code: 'unsupported',
        message: 'OpenWaggle cannot read TanStack Source requests on source.tanstack.com yet.',
      },
    ],
  ])('refuses %s before any driver is asked', async (_case, url, failure) => {
    const driver = readsDriver()
    configureChangeRequestDrivers([driver])

    expect(await read(url)).toMatchObject({
      ok: false,
      ...failure,
    })
    expect(driver.checks).not.toHaveBeenCalled()
  })

  it('reads a GitHub-shaped request on another host only once Settings call it GitHub', async () => {
    const driver = readsDriver()
    configureChangeRequestDrivers([driver])
    const url = 'https://git.example.com/acme/app/pull/7'

    const undecided = await read(url)
    configureSourceControlSettingsAccess({
      read: async () => ({
        ...DEFAULT_SETTINGS,
        sourceControlHostProviders: { 'git.example.com': 'github' },
      }),
      patch: async () => undefined,
    })
    const decided = await read(url)

    expect(undecided).toMatchObject({
      ok: false,
      code: 'unsupported',
      attention: { kind: 'choose-provider', host: 'git.example.com' },
    } satisfies Partial<ChangeRequestFailure>)
    expect(decided).toEqual({ ok: true, value: CHECKS })
    expect(driver.checks).toHaveBeenCalledWith({
      repository: { ...REPOSITORY, host: 'git.example.com' },
      number: 7,
    })
  })

  it('normalizes host:port when asking for or matching a provider choice', async () => {
    const driver = readsDriver()
    configureChangeRequestDrivers([driver])
    const url = 'https://git.example.com:8443/acme/app/pull/7'

    const undecided = await read(url)
    expect(undecided).toMatchObject({
      ok: false,
      code: 'unsupported',
      attention: { kind: 'choose-provider', host: 'git.example.com' },
    } satisfies Partial<ChangeRequestFailure>)

    // Bare-hostname choice applies to the port URL and overrides any stale host:port entry.
    configureSourceControlSettingsAccess({
      read: async () => ({
        ...DEFAULT_SETTINGS,
        sourceControlHostProviders: {
          'git.example.com:8443': 'github',
          'git.example.com': 'unsupported',
        },
      }),
      patch: async () => undefined,
    })
    expect(await read(url)).toMatchObject({ ok: false, code: 'unsupported' })

    configureSourceControlSettingsAccess({
      read: async () => ({
        ...DEFAULT_SETTINGS,
        sourceControlHostProviders: { 'git.example.com': 'github' },
      }),
      patch: async () => undefined,
    })
    expect(await read(url)).toEqual({ ok: true, value: CHECKS })
    expect(driver.checks).toHaveBeenCalledWith({
      repository: { ...REPOSITORY, host: 'git.example.com:8443' },
      number: 7,
    })
  })

  it('refuses a section it does not know', async () => {
    await expect(dispatch('change-request:read', [{ url: URL }, 'files'])).rejects.toThrow()
  })
})
