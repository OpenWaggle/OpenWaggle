import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureChangeRequestDrivers } from '../../source-control/change-request-service-runtime'
import { detail, fakeDriver } from '../../source-control/__tests__/change-request-service-fixtures'

const { openWorkingTreeMock, findCurrentChangeRequestMock } = vi.hoisted(() => ({
  openWorkingTreeMock: vi.fn(),
  findCurrentChangeRequestMock: vi.fn(),
}))

vi.mock('../../../services/source-control/working-tree-source-control', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openWorkingTreeSourceControl: openWorkingTreeMock,
}))

vi.mock('../../../services/source-control/fork-change-requests', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../services/source-control/fork-change-requests')>()
  findCurrentChangeRequestMock.mockImplementation(original.findCurrentChangeRequest)
  return { ...original, findCurrentChangeRequest: findCurrentChangeRequestMock }
})

const { localSourceControlState, resolveOpenChangeRequest } =
  await import('../vcs-status-source-control')

const REMOTE = { name: 'origin', url: 'git@git.acme.io:team/app.git' }
const REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'gitlab',
  host: 'git.acme.io',
  owner: 'team',
  repository: 'app',
}
const REQUEST = {
  title: 'Add the thing',
  url: 'https://git.acme.io/team/app/-/merge_requests/7',
  baseRef: 'main',
  headRef: 'feature',
  state: 'open' as const,
}

interface LookupAnswer {
  readonly ok: boolean
  readonly changeRequest?: typeof REQUEST
  readonly code?: 'unknown' | 'not-authenticated' | 'invalid-target' | 'no-change-request'
  readonly message?: string
}

function outcomeOf(answer: LookupAnswer) {
  const outcome: ChangeRequestOutcome<ChangeRequestSummary> =
    answer.ok && answer.changeRequest
      ? { ok: true, value: detail({ ...answer.changeRequest, repository: REPOSITORY }) }
      : { ok: false, code: answer.code ?? 'unknown', message: answer.message ?? '' }
  return outcome
}

/**
 * A resolved GitLab working tree whose request lookup, through the change-request service's driver,
 * answers each call in turn. The service caches nothing here, so each status read asks.
 */
function workingTreeAnswering(...answers: readonly LookupAnswer[]) {
  const findForBranch = vi.fn<NonNullable<ReturnType<typeof fakeDriver>['findForBranch']>>()
  for (const answer of answers) findForBranch.mockResolvedValueOnce(outcomeOf(answer))
  configureChangeRequestDrivers(
    [fakeDriver({ id: 'gitlab', findForBranch }, { branchLookup: true })],
    { ttlMs: 0 },
  )
  openWorkingTreeMock.mockResolvedValue({
    resolution: {
      kind: 'resolved',
      remote: REMOTE,
      repository: REPOSITORY,
      hostState: { host: 'git.acme.io', provider: 'gitlab', source: 'cli-sign-in' },
      attention: null,
    },
    sourceControl: {
      info: { id: 'gitlab', host: 'git.acme.io' },
      hostState: { host: 'git.acme.io', provider: 'gitlab', source: 'cli-sign-in' },
      repository: REPOSITORY,
      provider: { account: () => 'me' },
    },
  })
}

describe('source-control part of the VCS status', () => {
  beforeEach(() => {
    openWorkingTreeMock.mockReset()
  })

  afterEach(() => configureChangeRequestDrivers(null))

  it('carries the repository web address for provider fallbacks', async () => {
    openWorkingTreeMock.mockResolvedValue({
      resolution: {
        kind: 'resolved',
        remote: REMOTE,
        repository: REPOSITORY,
        hostState: { host: 'git.acme.io', provider: 'gitlab', source: 'cli-sign-in' },
        attention: null,
      },
      sourceControl: null,
    })

    await expect(localSourceControlState('/work', REMOTE)).resolves.toMatchObject({
      sourceControlProvider: { id: 'gitlab', host: 'git.acme.io' },
      sourceControlRepositoryUrl: 'https://git.acme.io/team/app',
    })
  })

  it('keeps the local status when resolving the host fails', async () => {
    openWorkingTreeMock.mockRejectedValue(new Error('settings unavailable'))

    await expect(localSourceControlState('/work', REMOTE)).resolves.toEqual({
      sourceControlProvider: null,
      sourceControlHost: null,
      sourceControlAttention: null,
      sourceControlRepositoryUrl: null,
    })
  })

  it("says what the branch's host can create, as its driver declares", async () => {
    workingTreeAnswering({ ok: false, code: 'no-change-request', message: 'none' })
    const findForBranch = vi.fn(async () => outcomeOf({ ok: false, code: 'no-change-request' }))
    configureChangeRequestDrivers(
      [
        fakeDriver(
          { id: 'gitlab', findForBranch, create: vi.fn() },
          { branchLookup: true, create: true, draftRequests: false },
        ),
      ],
      { ttlMs: 0 },
    )

    await expect(resolveOpenChangeRequest('/create', 'feature', REMOTE)).resolves.toMatchObject({
      changeRequest: null,
      changeRequestCreation: { create: true, draftRequests: false, browserCreate: true },
    })
  })

  it('keeps the remote status when resolving the host fails', async () => {
    openWorkingTreeMock.mockRejectedValue(new Error('settings unavailable'))

    await expect(resolveOpenChangeRequest('/work', 'feature', REMOTE)).resolves.toEqual({
      changeRequest: null,
      changeRequestAttention: null,
      changeRequestAccount: null,
    })
  })

  /*
   * Every turn re-reads the remote status. A lookup that failed for a passing reason (a timeout,
   * a rate limit, a dropped connection) answered "no request", so the Session Summary swapped its
   * "View MR" link for "Create MR" until the next read: the link flashed on most turns.
   */
  it('keeps the known request through a lookup that failed for a passing reason', async () => {
    workingTreeAnswering(
      { ok: true, changeRequest: REQUEST },
      { ok: false, code: 'unknown', message: 'timed out' },
      { ok: false, code: 'not-authenticated', message: 'signed out' },
    )

    await expect(resolveOpenChangeRequest('/kept', 'feature', REMOTE)).resolves.toMatchObject({
      changeRequest: REQUEST,
    })
    await expect(resolveOpenChangeRequest('/kept', 'feature', REMOTE)).resolves.toMatchObject({
      changeRequest: REQUEST,
      changeRequestAttention: null,
    })
    // An answer the user must act on is believed at once, as is a definite "no request".
    await expect(resolveOpenChangeRequest('/kept', 'feature', REMOTE)).resolves.toMatchObject({
      changeRequest: null,
      changeRequestAttention: { kind: 'not-signed-in' },
    })
  })

  it('believes a request outside the approved repository at once', async () => {
    workingTreeAnswering(
      { ok: true, changeRequest: REQUEST },
      { ok: false, code: 'invalid-target', message: 'outside the approved repository' },
    )

    await resolveOpenChangeRequest('/target', 'feature', REMOTE)
    await expect(resolveOpenChangeRequest('/target', 'feature', REMOTE)).resolves.toMatchObject({
      changeRequest: null,
    })
  })

  it('stops showing a remembered request when lookups keep failing', async () => {
    vi.useFakeTimers()
    try {
      workingTreeAnswering(
        { ok: true, changeRequest: REQUEST },
        { ok: false, code: 'unknown', message: 'timed out' },
        { ok: false, code: 'unknown', message: 'timed out' },
      )

      await resolveOpenChangeRequest('/aged', 'feature', REMOTE)
      vi.advanceTimersByTime(60_000)
      await expect(resolveOpenChangeRequest('/aged', 'feature', REMOTE)).resolves.toMatchObject({
        changeRequest: REQUEST,
      })
      // The request may have been merged or closed since it was last confirmed.
      vi.advanceTimersByTime(90_000)
      await expect(resolveOpenChangeRequest('/aged', 'feature', REMOTE)).resolves.toMatchObject({
        changeRequest: null,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('never lends one branch its request to another', async () => {
    workingTreeAnswering(
      { ok: true, changeRequest: REQUEST },
      { ok: false, code: 'unknown', message: 'timed out' },
    )

    await resolveOpenChangeRequest('/branches', 'feature', REMOTE)
    await expect(resolveOpenChangeRequest('/branches', 'other', REMOTE)).resolves.toMatchObject({
      changeRequest: null,
    })
  })

  // Issue #541: the request was remembered by working tree and branch only.
  it("never lends the old remote's request after the primary remote changed", async () => {
    workingTreeAnswering(
      { ok: true, changeRequest: REQUEST },
      { ok: false, code: 'unknown', message: 'timed out' },
    )

    await resolveOpenChangeRequest('/moved', 'feature', REMOTE)
    const moved = { name: 'origin', url: 'git@git.acme.io:someone-else/app.git' }
    await expect(resolveOpenChangeRequest('/moved', 'feature', moved)).resolves.toMatchObject({
      changeRequest: null,
    })
  })

  // Issue #541: the origin's own "no request" is sure, so a request it held was merged or closed.
  it('believes the origin when only the fork parent could not be asked', async () => {
    workingTreeAnswering()
    findCurrentChangeRequestMock
      .mockResolvedValueOnce(currentRequest({ ok: true, changeRequest: REQUEST }, REPOSITORY))
      .mockResolvedValueOnce(currentRequest(NO_REQUEST, REPOSITORY, true))

    await resolveOpenChangeRequest('/origin-held', 'feature', REMOTE)
    await expect(
      resolveOpenChangeRequest('/origin-held', 'feature', REMOTE),
    ).resolves.toMatchObject({ changeRequest: null })
  })

  it('keeps a request held by the fork parent when the parent could not be asked', async () => {
    workingTreeAnswering()
    findCurrentChangeRequestMock
      .mockResolvedValueOnce(currentRequest({ ok: true, changeRequest: REQUEST }, PARENT))
      .mockResolvedValueOnce(currentRequest(NO_REQUEST, REPOSITORY, true))

    await resolveOpenChangeRequest('/parent-held', 'feature', REMOTE)
    await expect(
      resolveOpenChangeRequest('/parent-held', 'feature', REMOTE),
    ).resolves.toMatchObject({ changeRequest: REQUEST })
  })
})

const PARENT = { ...REPOSITORY, owner: 'upstream-team' }
const NO_REQUEST = { ok: false, code: 'no-change-request', message: 'No change request.' }

function currentRequest(result: unknown, repository: unknown, forkLookupFailed = false) {
  return { result, account: 'me', repository, forkLookupFailed }
}
