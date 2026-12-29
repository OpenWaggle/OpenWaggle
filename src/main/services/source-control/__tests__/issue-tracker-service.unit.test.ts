import { type IssueDetail, NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import {
  getIssueTrackerDriver,
  listIssueTrackerDrivers,
  registerIssueTrackerDriver,
  unregisterIssueTrackerDriver,
} from '../issue-tracker-registry'
import { createIssueTrackerService } from '../issue-tracker-service'
import { configureIssueTrackerDrivers, issueTrackerService } from '../issue-tracker-service-runtime'

function sampleDetail(overrides: Partial<IssueDetail> = {}) {
  const detail: IssueDetail = {
    tracker: 'custom-tracker',
    host: 'issues.example.test',
    repository: 'acme/widgets',
    number: 12,
    url: 'https://issues.example.test/acme/widgets/issues/12',
    title: 'Add issue tracker support',
    state: 'open',
    stateReason: null,
    author: { login: 'mona', name: 'Mona', avatarUrl: null },
    assignees: [],
    labels: [],
    commentCount: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
    closedAt: null,
    body: 'Details here.',
    reactions: [],
    locked: false,
    ...overrides,
  }
  return detail
}

function makeFakeDriver(id: string, overrides: Partial<IssueTrackerDriver> = {}) {
  const driver: IssueTrackerDriver = {
    id,
    capabilities: {
      ...NO_ISSUE_CAPABILITIES,
      listStates: ['open', 'closed', 'all'],
      comments: true,
      create: true,
      edit: true,
      editState: true,
    },
    list: vi.fn(async () => ({ ok: true as const, value: { items: [], nextCursor: null } })),
    detail: vi.fn(async () => ({ ok: true as const, value: sampleDetail({ tracker: id }) })),
    comments: vi.fn(async () => ({
      ok: true as const,
      value: { items: [], nextCursor: null, totalCount: 0 },
    })),
    create: vi.fn(async (_target, input) => ({
      ok: true as const,
      value: sampleDetail({ tracker: id, number: 13, title: input.title }),
    })),
    update: vi.fn(async (_target, input) => ({
      ok: true as const,
      value: sampleDetail({ tracker: id, title: input.title ?? 'Updated' }),
    })),
    setState: vi.fn(async (_target, input) => ({
      ok: true as const,
      value: sampleDetail({ tracker: id, state: input.state }),
    })),
    comment: vi.fn(async () => ({ ok: true as const, value: null })),
    ...overrides,
  }
  return driver
}

afterEach(() => {
  unregisterIssueTrackerDriver('custom-tracker')
  configureIssueTrackerDrivers(null)
})

describe('issue tracker registry seam', () => {
  it('registers, looks up, lists, and unregisters custom extension drivers', () => {
    const driver = makeFakeDriver('custom-tracker')
    registerIssueTrackerDriver(driver)
    expect(getIssueTrackerDriver('custom-tracker')).toBe(driver)
    expect(listIssueTrackerDrivers().map((d) => d.id)).toContain('custom-tracker')
    expect(unregisterIssueTrackerDriver('custom-tracker')).toBe(true)
    expect(getIssueTrackerDriver('custom-tracker')).toBeNull()
  })

  it('forwards runtime service calls through configured test drivers', async () => {
    const driver = makeFakeDriver('github')
    configureIssueTrackerDrivers([driver])
    const outcome = await issueTrackerService().use((service) =>
      service.detail({
        tracker: 'github',
        host: 'github.com',
        owner: 'acme',
        repository: 'widgets',
        number: 12,
      }),
    )
    expect(outcome.ok).toBe(true)
    expect(driver.detail).toHaveBeenCalledOnce()
  })
})

describe('createIssueTrackerService caching and invalidation', () => {
  const TARGET = {
    tracker: 'custom-tracker',
    host: 'issues.example.test',
    owner: 'acme',
    repository: 'widgets',
    number: 12,
  } as const

  it('caches detail reads within TTL, coalesces concurrent reads, and invalidates on write', async () => {
    let clock = 1_000
    const detailSpy = vi.fn(async () => ({ ok: true as const, value: sampleDetail() }))
    const driver = makeFakeDriver('custom-tracker', { detail: detailSpy })
    const service = createIssueTrackerService({
      drivers: [driver],
      ttlMs: 10_000,
      now: () => clock,
    })
    const reads: string[] = []
    const changes: string[] = []
    service.onRead((read) => reads.push(read.kind))
    service.onAnyChange((change) => changes.push(change.reason))

    const [a, b] = await Promise.all([service.detail(TARGET), service.detail(TARGET)])
    expect(a.ok && b.ok).toBe(true)
    expect(detailSpy).toHaveBeenCalledTimes(1)

    clock += 5_000
    await service.detail(TARGET)
    expect(detailSpy).toHaveBeenCalledTimes(1)

    await service.comment(TARGET, 'Looks good')
    expect(changes).toContain('write')

    await service.detail(TARGET)
    expect(detailSpy).toHaveBeenCalledTimes(2)
    expect(reads).toContain('detail')
  })

  it('returns unsupported when a capability flag is false', async () => {
    const driver = makeFakeDriver('custom-tracker')
    const service = createIssueTrackerService({ drivers: [driver] })
    const outcome = await service.listInvolvingViewer({
      target: { tracker: 'custom-tracker', host: 'issues.example.test' },
      involvement: 'assigned',
      state: 'open',
      limit: 10,
    })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.code).toBe('unsupported')
  })
})
