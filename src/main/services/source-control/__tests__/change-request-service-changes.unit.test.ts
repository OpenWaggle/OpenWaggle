import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  fakeDriver,
  ok,
  REPOSITORY,
  REQUEST,
  serviceWith,
} from './change-request-service-fixtures'

describe('change-request service change notices', () => {
  it('tells subscribers when a fresh read answers something new', async () => {
    const detailRead = vi
      .fn<ChangeRequestDriver['detail']>()
      .mockResolvedValueOnce(ok(detail()))
      .mockResolvedValueOnce(ok(detail()))
      .mockResolvedValueOnce(ok(detail({ headCommit: 'def' })))
    const { service } = serviceWith([fakeDriver({ detail: detailRead })])
    const listener = vi.fn()
    service.onAnyChange(listener)

    await service.detail(REQUEST)
    await service.detail(REQUEST, { fresh: true })
    expect(listener).not.toHaveBeenCalled()
    await service.detail(REQUEST, { fresh: true })
    expect(listener).toHaveBeenCalledWith({
      repository: REPOSITORY,
      number: 7,
      reason: 'read-changed',
    })
  })

  it('follows a live-events driver while the request has subscribers', async () => {
    let hostChanged: () => void = () => undefined
    const stop = vi.fn()
    const subscribeEvents = vi.fn((_target: unknown, onChange: () => void) => {
      hostChanged = onChange
      return stop
    })
    const driver = fakeDriver({ subscribeEvents }, { liveEvents: true })
    const { service } = serviceWith([driver])
    const listener = vi.fn()

    const first = service.onChange(REQUEST, listener)
    const second = service.onChange({ ...REQUEST, workingPath: '/checkout' }, vi.fn())
    expect(subscribeEvents).toHaveBeenCalledTimes(1)

    await service.detail(REQUEST)
    hostChanged()
    await service.detail(REQUEST)
    expect(driver.detail).toHaveBeenCalledTimes(2)
    expect(listener).toHaveBeenCalledWith({
      repository: REPOSITORY,
      number: 7,
      reason: 'host-event',
    })

    first()
    expect(stop).not.toHaveBeenCalled()
    second()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('drops cached state when a caller invalidates a request after an outside write', async () => {
    const driver = fakeDriver()
    const { service } = serviceWith([driver])
    const listener = vi.fn()
    service.onChange(REQUEST, listener)

    await service.detail(REQUEST)
    service.invalidate(REQUEST)
    await service.detail(REQUEST)

    expect(driver.detail).toHaveBeenCalledTimes(2)
    expect(listener).toHaveBeenCalledWith({
      repository: REPOSITORY,
      number: 7,
      reason: 'invalidated',
    })
  })
})
