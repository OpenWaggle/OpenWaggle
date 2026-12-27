import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { describe, expect, it, vi } from 'vitest'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import type { ChangeRequestChange } from '../change-request-service-changes'
import {
  deferred,
  detail,
  fakeDriver,
  ok,
  REPOSITORY,
  REQUEST,
  serviceWith,
  TTL_MS,
} from './change-request-service-fixtures'

describe('change-request service reads', () => {
  it('serves a repeated read from the cache until the TTL passes or the caller asks fresh', async () => {
    const driver = fakeDriver()
    const { service, advance } = serviceWith([driver])

    await expect(service.detail(REQUEST)).resolves.toMatchObject({ ok: true, value: { number: 7 } })
    await service.detail({ ...REQUEST, workingPath: '/elsewhere' })
    expect(driver.detail).toHaveBeenCalledTimes(1)

    await service.detail(REQUEST, { fresh: true })
    expect(driver.detail).toHaveBeenCalledTimes(2)

    advance(TTL_MS)
    await service.detail(REQUEST)
    expect(driver.detail).toHaveBeenCalledTimes(3)
  })

  it('sends a read that prepares a write to the driver, sharing and keeping nothing', async () => {
    const driver = fakeDriver()
    const { service } = serviceWith([driver])

    await service.viewer({ repository: REPOSITORY })
    await service.viewer({ repository: REPOSITORY, preparesWrite: true })
    await service.viewer({ repository: REPOSITORY })

    expect(driver.viewer).toHaveBeenCalledTimes(2)
    expect(driver.viewer).toHaveBeenLastCalledWith({ repository: REPOSITORY, preparesWrite: true })
  })

  it('asks a driver that keeps no cache on every read, as each CLI call did', async () => {
    const driver = fakeDriver({ cachesReads: false })
    const { service } = serviceWith([driver])
    const list = () =>
      service.list({ target: { repository: REPOSITORY }, state: 'open', limit: 10 })

    await Promise.all([list(), list()])
    await list()

    expect(driver.list).toHaveBeenCalledTimes(3)
  })

  it('shares one driver call between concurrent reads of the same section', async () => {
    const pending = deferred<ChangeRequestOutcome<ChangeRequestDetail>>()
    const driver = fakeDriver({ detail: vi.fn(() => pending.promise) })
    const { service } = serviceWith([driver])

    const first = service.detail(REQUEST)
    const second = service.detail(REQUEST, { fresh: true })
    pending.resolve(ok(detail()))

    const answers = await Promise.all([first, second])
    expect(answers[0]).toEqual(answers[1])
    expect(driver.detail).toHaveBeenCalledTimes(1)
  })

  it('does not cache failures', async () => {
    const detailRead = vi
      .fn<ChangeRequestDriver['detail']>()
      .mockResolvedValueOnce({ ok: false, code: 'unknown', message: 'timeout' })
      .mockResolvedValueOnce(ok(detail()))
    const { service } = serviceWith([fakeDriver({ detail: detailRead })])

    await expect(service.detail(REQUEST)).resolves.toMatchObject({ ok: false })
    await expect(service.detail(REQUEST)).resolves.toMatchObject({ ok: true })
    expect(detailRead).toHaveBeenCalledTimes(2)
  })

  it('turns a driver that throws into a failure', async () => {
    const driver = fakeDriver({
      detail: vi.fn(async () => {
        throw new Error('boom')
      }),
    })
    const { service } = serviceWith([driver])

    await expect(service.detail(REQUEST)).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: 'boom',
    })
  })

  // change-request-service-cache.ts, settledOutcome: redactSensitiveText knew no provider token.
  it('redacts a provider token in the error a driver throws', async () => {
    const driver = fakeDriver({
      detail: vi.fn(async () => {
        throw new Error(`GET failed for tsp_${'q7Hk2LmZ'.repeat(4)}`)
      }),
    })
    const { service } = serviceWith([driver])

    await expect(service.detail(REQUEST)).resolves.toMatchObject({
      message: 'GET failed for [REDACTED_TOKEN]',
    })
  })
})

describe('change-request service writes', () => {
  it('drops the request and its lists after a write and tells subscribers', async () => {
    const driver = fakeDriver()
    const { service } = serviceWith([driver])
    const changes: ChangeRequestChange[] = []
    service.onChange(REQUEST, (change) => changes.push(change))

    await service.detail(REQUEST)
    await service.list({ target: { repository: REPOSITORY }, state: 'open', limit: 10 })
    await expect(service.comment(REQUEST, 'Looks good')).resolves.toEqual(ok(null))
    await service.detail(REQUEST)
    await service.list({ target: { repository: REPOSITORY }, state: 'open', limit: 10 })

    expect(driver.detail).toHaveBeenCalledTimes(2)
    expect(driver.list).toHaveBeenCalledTimes(2)
    expect(changes).toEqual([{ repository: REPOSITORY, number: 7, reason: 'write' }])
  })

  it("marks an action's change as read already when the action answered the request", async () => {
    const driver = fakeDriver()
    const { service } = serviceWith([driver])
    const changes: ChangeRequestChange[] = []
    const reads: unknown[] = []
    service.onAnyChange((change) => changes.push(change))
    service.onRead((read) => reads.push(read))

    await service.runAction(REQUEST, { action: 'merge', method: 'squash', expectedHeadCommit: 'h' })

    expect(reads).toHaveLength(1)
    expect(changes).toEqual([
      { repository: REPOSITORY, number: 7, reason: 'write', readReported: true },
    ])
  })

  it('keeps a read that was in flight during a write from answering later callers', async () => {
    const stale = deferred<ChangeRequestOutcome<ChangeRequestDetail>>()
    const detailRead = vi
      .fn<ChangeRequestDriver['detail']>()
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue(ok(detail({ title: 'After the comment' })))
    const { service } = serviceWith([fakeDriver({ detail: detailRead })])

    const before = service.detail(REQUEST)
    await service.comment(REQUEST, 'Updated')
    const after = await service.detail(REQUEST)
    stale.resolve(ok(detail({ title: 'Before the comment' })))
    await before

    expect(after).toMatchObject({ ok: true, value: { title: 'After the comment' } })
    await expect(service.detail(REQUEST)).resolves.toMatchObject({
      value: { title: 'After the comment' },
    })
    expect(detailRead).toHaveBeenCalledTimes(2)
  })

  it('refuses a merge method or action the driver does not declare, without calling it', async () => {
    const driver = fakeDriver()
    const { service } = serviceWith([driver])

    await expect(
      service.runAction(REQUEST, { action: 'merge', method: 'rebase', expectedHeadCommit: 'abc' }),
    ).resolves.toMatchObject({ ok: false, code: 'unsupported' })
    await expect(service.runAction(REQUEST, { action: 'close' })).resolves.toMatchObject({
      ok: false,
      code: 'unsupported',
    })
    await expect(
      service.runAction(REQUEST, { action: 'merge', method: 'squash', expectedHeadCommit: ' ' }),
    ).resolves.toMatchObject({ ok: false, code: 'invalid-target' })
    expect(driver.runAction).not.toHaveBeenCalled()

    await expect(
      service.runAction(REQUEST, { action: 'merge', method: 'squash', expectedHeadCommit: 'abc' }),
    ).resolves.toMatchObject({ ok: true, value: { state: 'merged' } })
  })
})

describe('change-request service drivers and capabilities', () => {
  it('reports each driver capabilities, with flags whose methods are missing turned off', () => {
    const { service } = serviceWith([
      fakeDriver({}, { checks: true, reactions: true }),
      fakeDriver({ id: 'gitlab' }, { hostWideList: false }),
    ])

    expect(service.capabilities('github')).toMatchObject({
      comment: true,
      checks: false,
      reactions: false,
      actions: ['merge'],
      mergeMethods: ['squash'],
    })
    expect(service.capabilities('gitlab')).toMatchObject({ comment: true })
    expect(service.capabilities('bitbucket')).toBeNull()
    expect(service.providers()).toEqual(['github', 'gitlab'])
  })

  it('answers unsupported for a provider with no driver and for a missing method', async () => {
    const { service } = serviceWith([fakeDriver()])
    const gitlab = { ...REQUEST, repository: { ...REPOSITORY, provider: 'gitlab' as const } }

    await expect(service.detail(gitlab)).resolves.toMatchObject({
      ok: false,
      code: 'unsupported',
      message: 'OpenWaggle cannot read GitLab requests on github.com yet.',
    })
    await expect(service.checks(REQUEST)).resolves.toMatchObject({
      ok: false,
      code: 'unsupported',
      message: 'OpenWaggle cannot read checks on github.com.',
    })
    await expect(service.detail({ ...REQUEST, number: 0 })).resolves.toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
  })

  it('routes by the repository identity provider, so a second driver needs no service change', async () => {
    const github = fakeDriver()
    const gitlab = fakeDriver({ id: 'gitlab' })
    const { service } = serviceWith([github, gitlab])

    await service.detail({ ...REQUEST, repository: { ...REPOSITORY, provider: 'gitlab' } })

    expect(gitlab.detail).toHaveBeenCalledTimes(1)
    expect(github.detail).not.toHaveBeenCalled()
  })
})
