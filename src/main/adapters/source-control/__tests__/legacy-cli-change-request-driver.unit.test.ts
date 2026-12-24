import type {
  SourceControlRepositoryIdentity,
  VcsChangeRequestDetails,
} from '@shared/types/change-request'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { SourceControlProvider } from '../../../ports/source-control-provider'
import { createChangeRequestService } from '../../../services/source-control/change-request-service'
import { capabilityGaps } from '../../../services/source-control/change-request-service-registry'
import { fakeDriver } from '../../../services/source-control/__tests__/change-request-service-fixtures'
import { createLegacyCliChangeRequestDriver } from '../legacy-cli-change-request-driver'

const REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'gitlab',
  host: 'gitlab.example.com',
  owner: 'group/sub',
  repository: 'app',
}
const URL_7 = 'https://gitlab.example.com/group/sub/app/-/merge_requests/7'
const TARGET = { repository: REPOSITORY, number: 7, workingPath: '/repo' }

function details(overrides: Partial<VcsChangeRequestDetails> = {}) {
  const value: VcsChangeRequestDetails = {
    title: 'Fix',
    url: URL_7,
    baseRef: 'main',
    headRef: 'fix',
    state: 'open',
    reference: '7',
    headCommit: 'abc',
    author: 'jdoe',
    changedFiles: 1,
    additions: 2,
    deletions: 1,
    files: [],
    checks: [
      { name: 'test', status: 'passed', url: null },
      { name: 'lint', status: 'failed', url: null },
    ],
    reviewDecision: 'approved',
    mergeability: 'mergeable',
    commentsCount: 0,
    reviewsCount: 1,
    reviewThreadsCount: null,
    unresolvedReviewThreadsCount: null,
    merge: { allowed: true, reason: null, methods: ['merge'] },
    ...overrides,
  }
  return value
}

function driverFor(provider: Partial<SourceControlProvider>) {
  const bound = fromPartial<SourceControlProvider>({ account: () => 'jdoe', ...provider })
  return createLegacyCliChangeRequestDriver('gitlab', async () => bound)
}

describe('legacy CLI change-request driver', () => {
  it('declares only what the CLI adapters do, and has a method for each flag', () => {
    const driver = driverFor({})

    expect(capabilityGaps(driver)).toEqual([])
    expect(driver.capabilities).toMatchObject({
      listStates: ['open'],
      actions: ['merge'],
      checks: false,
      activity: false,
      hostWideList: false,
    })
  })

  it('reads only in a checkout, which the service tells a background reader', () => {
    const service = createChangeRequestService({ drivers: [fakeDriver(), driverFor({})] })

    expect(service.readsWithoutCheckout('gitlab')).toBe(false)
    expect(service.readsWithoutCheckout('github')).toBe(true)
    expect(service.readsWithoutCheckout('tanstack-source')).toBe(false)
  })

  it('maps the CLI detail to the contract and names the account it ran as', async () => {
    const getChangeRequestDetails = vi.fn(async () => ({
      ok: true as const,
      changeRequest: details(),
    }))
    const driver = driverFor({ getChangeRequestDetails })

    await expect(driver.detail(TARGET)).resolves.toMatchObject({
      ok: true,
      account: 'jdoe',
      value: { repository: REPOSITORY, number: 7, checksState: 'failing', headCommit: 'abc' },
    })
    expect(getChangeRequestDetails).toHaveBeenCalledWith('/repo', '7')
  })

  it('refuses an answer about another request', async () => {
    const driver = driverFor({
      getChangeRequestDetails: async () => ({
        ok: true,
        changeRequest: details({ url: URL_7.replace('/7', '/8'), reference: '8' }),
      }),
    })

    await expect(driver.detail(TARGET)).resolves.toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
  })

  it('merges pinned to the expected head commit', async () => {
    const mergeChangeRequest = vi.fn(async () => ({
      ok: true as const,
      changeRequest: details({ state: 'merged' }),
    }))
    const driver = driverFor({ mergeChangeRequest })

    await expect(
      driver.runAction?.(TARGET, { action: 'merge', method: 'squash', expectedHeadCommit: 'abc' }),
    ).resolves.toMatchObject({ ok: true, value: { state: 'merged' } })
    expect(mergeChangeRequest).toHaveBeenCalledWith('/repo', '7', 'squash', 'abc')
  })

  it('needs a checkout to run the CLI in', async () => {
    const driver = driverFor({})

    await expect(driver.detail({ repository: REPOSITORY, number: 7 })).resolves.toMatchObject({
      ok: false,
      code: 'invalid-target',
      message: 'The glab CLI needs a checkout of the repository.',
    })
  })

  it('passes a CLI failure through with its attention', async () => {
    const driver = driverFor({
      listChangeRequests: async () => ({
        ok: false,
        code: 'cli-missing',
        message: 'glab is not installed',
      }),
    })

    await expect(driver.list({ target: TARGET, state: 'open', limit: 10 })).resolves.toMatchObject({
      ok: false,
      code: 'cli-missing',
    })
  })
})
