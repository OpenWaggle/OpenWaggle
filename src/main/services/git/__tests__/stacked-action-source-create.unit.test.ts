import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureChangeRequestDrivers } from '../../source-control/change-request-service-runtime'
import {
  detail,
  fakeDriver,
  ok,
} from '../../source-control/__tests__/change-request-service-fixtures'

/*
 * Creating a pull request from the Session Summary on TanStack Source (#702 PR 5). The stacked
 * action read the repository through resolveSourceControlProvider, which answers null for Source
 * (it has no CLI adapter), so its preflight and its create said "No supported source control
 * provider." before the driver was asked.
 */

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.example.test',
  owner: 'acme',
  repository: 'app',
}

vi.mock('../../source-control/change-request-provider', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../source-control/change-request-provider')>()
  return {
    ...real,
    resolveSourceControlRepository: async () => ({
      repository: SOURCE,
      info: { id: SOURCE.provider, host: SOURCE.host },
      remoteName: 'origin',
      provider: null,
    }),
  }
})

const { createStackedActionDeps } = await import('../stacked-action-run')
const { preflightChangeRequest } = await import('../change-request-operations')
const { changeRequestReadiness } = await import('../../source-control/change-request-provider')

afterEach(() => configureChangeRequestDrivers(null))

describe('creating a TanStack Source pull request from the Session Summary', () => {
  it("checks the driver's sign-in for a write, then creates through the change-request service", async () => {
    const viewer = vi.fn(async () => ok({ login: 'mona' }))
    const create = vi.fn(async () =>
      ok(detail({ url: 'https://source.example.test/@acme/app/pull/9', number: 9 })),
    )
    configureChangeRequestDrivers(
      [
        fakeDriver(
          { id: 'tanstack-source', viewer, create },
          { create: true, draftRequests: true },
        ),
      ],
      { ttlMs: 0 },
    )
    const deps = createStackedActionDeps()

    expect(await deps.preflightChangeRequest('/repo')).toEqual({
      ok: true,
      status: { authenticated: true, account: 'mona', host: SOURCE.host },
    })
    expect(viewer).toHaveBeenCalledWith(
      expect.objectContaining({ repository: SOURCE, preparesWrite: true }),
    )

    const payload = { headRef: 'feature', baseRef: 'main', title: 'Add it', draft: true }
    expect(await deps.openChangeRequest('/repo', payload)).toMatchObject({
      ok: true,
      changeRequest: { url: 'https://source.example.test/@acme/app/pull/9' },
    })
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ repository: SOURCE }), payload)
  })

  // change-request-operations.ts read the provider through resolveSourceControlProvider.
  it("answers the window's create preflight with the provider and the driver's sign-in", async () => {
    configureChangeRequestDrivers([
      fakeDriver({ id: 'tanstack-source', viewer: vi.fn(async () => ok({ login: 'mona' })) }),
    ])

    const preflight = await Effect.runPromise(
      preflightChangeRequest('/repo', {
        headRef: 'feature',
        title: 'Add it',
        createFeatureBranch: false,
      }),
    )

    expect(preflight).toMatchObject({
      provider: { id: 'tanstack-source', host: SOURCE.host },
      readiness: { ok: true, status: { authenticated: true, account: 'mona' } },
      browserUrl: null,
      plannedHeadRef: 'feature',
    })
  })

  it('refuses, without throwing, a CLI-signed provider that has no adapter here', async () => {
    configureChangeRequestDrivers([fakeDriver({ id: 'gitlab' })])
    const gitlab = { ...SOURCE, provider: 'gitlab' as const }

    expect(
      await changeRequestReadiness(
        { provider: null, info: { id: 'gitlab', host: SOURCE.host }, repository: gitlab },
        '/repo',
      ),
    ).toMatchObject({ ok: false, code: 'unknown' })
  })
})
