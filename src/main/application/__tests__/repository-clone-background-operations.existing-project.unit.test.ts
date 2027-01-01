import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequestPageBackend } from '../../services/source-control/change-request-page-backend'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'

const mocks = vi.hoisted(() => ({ findProjectByRemote: vi.fn() }))

vi.mock('../repository-clone-existing-project', () => ({
  findProjectByRemote: mocks.findProjectByRemote,
  forgetProjectRemotes: vi.fn(),
}))

const { runBackgroundRepositoryCloneOperation } =
  await import('../repository-clone-background-operations')

const settings: SettingsServiceShape = {
  get: () => Effect.succeed({ ...DEFAULT_SETTINGS }),
  update: () => Effect.void,
  initialize: () => Effect.succeed({ ...DEFAULT_SETTINGS }),
  flushForTests: () => Effect.void,
}

function inspect(url: string, projectOf: ChangeRequestPageBackend['projectOf']) {
  const backend: ChangeRequestPageBackend = fromPartial({
    hosts: async () => [{ provider: 'github', host: 'github.com' }],
    projectOf,
  })
  return Effect.runPromise(
    runBackgroundRepositoryCloneOperation({ action: 'inspect-url', url }, backend).pipe(
      Effect.provideService(SettingsService, settings),
    ),
  )
}

beforeEach(() => {
  mocks.findProjectByRemote.mockReset().mockResolvedValue('/work/from-remotes')
})

describe('the already-a-project check of inspect-url (#811)', () => {
  it('trusts the catalogue for a URL on a connected host, even when it finds nothing', async () => {
    const result = await inspect('https://github.com/acme/widgets.git', async () => null)

    expect(result).toMatchObject({ ok: true, existingProjectPath: null })
    expect(mocks.findProjectByRemote).not.toHaveBeenCalled()
  })

  it('answers with the catalogue match for a connected host without reading any remote', async () => {
    const result = await inspect('git@github.com:acme/widgets.git', async () => '/work/widgets')

    expect(result).toMatchObject({ ok: true, existingProjectPath: '/work/widgets' })
    expect(mocks.findProjectByRemote).not.toHaveBeenCalled()
  })

  it('matches a URL on a host the catalogue has no identities for through the kept remotes', async () => {
    const projectOf = vi.fn(async () => null)

    const result = await inspect('https://git.example.test/acme/widgets.git', projectOf)

    expect(result).toMatchObject({ ok: true, existingProjectPath: '/work/from-remotes' })
    expect(projectOf).not.toHaveBeenCalled()
    expect(mocks.findProjectByRemote).toHaveBeenCalledTimes(1)
  })

  it('falls back to the kept remotes when the catalogue cannot answer', async () => {
    const result = await inspect('https://github.com/acme/widgets.git', async () => {
      throw new Error('catalogue unavailable')
    })

    expect(result).toMatchObject({ ok: true, existingProjectPath: '/work/from-remotes' })
  })
})
