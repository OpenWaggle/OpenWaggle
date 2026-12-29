import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import { describe, expect, it, vi } from 'vitest'
import { lazyChangeRequestDriver } from '../change-request-lazy-driver'
import { effectiveCapabilities } from '../change-request-service-registry'
import { deferred, fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'

const DECLARED = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  listStates: ['open', 'merged'],
  hostWideList: true,
  hostListFilters: ['labels'],
  checks: true,
  liveEvents: true,
} as const

const CHECKS: ChangeRequestChecks = { headCommit: 'abc', state: 'passing', checks: [] }

const TARGET = { repository: { ...REPOSITORY, provider: 'tanstack-source' as const }, number: 3 }

describe('a driver registered before its module loads', () => {
  it('declares what its capabilities say and loads nothing until a call', async () => {
    const load = vi.fn(async () => fakeDriver({ id: 'tanstack-source' }))
    const driver = lazyChangeRequestDriver({ id: 'tanstack-source', capabilities: DECLARED }, load)

    expect(driver.id).toBe('tanstack-source')
    expect(effectiveCapabilities(driver)).toEqual(DECLARED)
    expect(load).not.toHaveBeenCalled()

    await driver.summary(TARGET)
    await driver.detail(TARGET)

    expect(load).toHaveBeenCalledOnce()
  })

  it("answers each call with the loaded driver's answer", async () => {
    const checks = vi.fn(async () => ok(CHECKS))
    const driver = lazyChangeRequestDriver({ id: 'gitlab', capabilities: DECLARED }, async () =>
      fakeDriver({ id: 'gitlab', checks }),
    )

    await expect(driver.checks?.(TARGET)).resolves.toEqual(ok(CHECKS))
    expect(checks).toHaveBeenCalledWith(TARGET)
  })

  // The proxy had no approveWorkflowRuns, so effectiveCapabilities turned a declared approval off.
  it('passes an approval of waiting workflow runs to the loaded driver', async () => {
    const approveWorkflowRuns = vi.fn(async () => ok(null))
    const capabilities = { ...DECLARED, approveWorkflowRuns: true }
    const driver = lazyChangeRequestDriver({ id: 'gitlab', capabilities }, async () =>
      fakeDriver({ id: 'gitlab', approveWorkflowRuns }),
    )

    expect(effectiveCapabilities(driver).approveWorkflowRuns).toBe(true)
    await expect(
      driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: 'abc' }),
    ).resolves.toEqual(ok(null))
    expect(approveWorkflowRuns).toHaveBeenCalledWith(TARGET, { expectedHeadCommit: 'abc' })
  })

  it('answers a failure when the module does not load, and tries again on the next call', async () => {
    const load = vi
      .fn<() => Promise<ReturnType<typeof fakeDriver>>>()
      .mockRejectedValueOnce(new Error('missing file'))
      .mockResolvedValue(fakeDriver({ id: 'tanstack-source' }))
    const driver = lazyChangeRequestDriver({ id: 'tanstack-source', capabilities: DECLARED }, load)

    await expect(driver.viewer(TARGET)).resolves.toMatchObject({
      ok: false,
      code: 'unknown',
      message: expect.stringContaining('could not load its TanStack Source support'),
    })
    await expect(driver.viewer(TARGET)).resolves.toEqual(ok({ login: 'octocat' }))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('answers unsupported for a method the loaded driver lacks, never throws', async () => {
    const driver = lazyChangeRequestDriver({ id: 'gitlab', capabilities: DECLARED }, async () =>
      fakeDriver({ id: 'gitlab' }),
    )

    await expect(driver.checks?.(TARGET)).resolves.toMatchObject({
      ok: false,
      code: 'unsupported',
    })
  })

  it('follows events once loaded, and a stop before the load follows nothing', async () => {
    const loaded = deferred<ReturnType<typeof fakeDriver>>()
    const stopLoaded = vi.fn()
    const subscribe = vi.fn(() => stopLoaded)
    const driver = lazyChangeRequestDriver(
      { id: 'tanstack-source', capabilities: DECLARED },
      () => loaded.promise,
    )

    const stopEarly = driver.subscribeEvents?.(TARGET, () => undefined)
    stopEarly?.()
    const stopLater = driver.subscribeEvents?.(TARGET, () => undefined)
    loaded.resolve(fakeDriver({ id: 'tanstack-source', subscribeEvents: subscribe }))
    await loaded.promise
    await Promise.resolve()

    expect(subscribe).toHaveBeenCalledOnce()
    stopLater?.()
    expect(stopLoaded).toHaveBeenCalledOnce()
  })

  it('follows nothing, and leaves no unhandled rejection, when the driver throws as it subscribes', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const driver = lazyChangeRequestDriver(
        { id: 'tanstack-source', capabilities: DECLARED },
        async () =>
          fakeDriver({
            id: 'tanstack-source',
            subscribeEvents: () => {
              throw new Error('stream refused')
            },
          }),
      )

      const stop = driver.subscribeEvents?.(TARGET, () => undefined)
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(unhandled).not.toHaveBeenCalled()
      expect(() => stop?.()).not.toThrow()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  // change-request-lazy-driver.ts, subscribeEvents: `stop?.()` ran outside any `try`.
  it("never throws at the caller when the driver's stop throws", async () => {
    const driver = lazyChangeRequestDriver(
      { id: 'tanstack-source', capabilities: DECLARED },
      async () =>
        fakeDriver({
          id: 'tanstack-source',
          subscribeEvents: () => () => {
            throw new Error('stream already closed')
          },
        }),
    )

    const stop = driver.subscribeEvents?.(TARGET, () => undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(() => stop?.()).not.toThrow()
  })
})
