import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it, vi } from 'vitest'
import {
  type CachedProjectAvatar,
  ProjectIconSource,
  type ProjectIconSourceShape,
} from '../../ports/project-icon-source'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { PROJECT_AVATAR_TTL_MS, resolveProjectIcon } from '../project-icon-service'

const LOCAL = 'data:image/png;base64,bG9jYWw='
const AVATAR = 'data:image/png;base64,YXZhdGFy'
const NEWER_AVATAR = 'data:image/png;base64,bmV3ZXI='
const DAY_MS = 24 * 60 * 60 * 1000

interface Scenario {
  readonly local?: string | null
  readonly owner?: string | null
  readonly allowAvatars?: boolean
  readonly cached?: CachedProjectAvatar | null
  /** What the network answers; null stands for an offline or failing request. */
  readonly network?: string | null
}

function harness(scenario: Scenario) {
  const stored: { value: CachedProjectAvatar | null } = { value: scenario.cached ?? null }
  const source = {
    findLocalIcon: vi.fn(() => Effect.succeed(scenario.local ?? null)),
    readGitHubOwner: vi.fn(() => Effect.succeed(scenario.owner ?? null)),
    readCachedAvatar: vi.fn(() => Effect.succeed(stored.value)),
    writeCachedAvatar: vi.fn((_owner: string, avatar: CachedProjectAvatar) =>
      Effect.sync(() => {
        stored.value = avatar
      }),
    ),
    fetchAvatar: vi.fn(() => Effect.succeed(scenario.network ?? null)),
  } satisfies ProjectIconSourceShape
  const layer = Layer.mergeAll(
    Layer.succeed(ProjectIconSource, source),
    Layer.succeed(
      SettingsService,
      fromPartial<SettingsServiceShape>({
        get: () =>
          Effect.succeed({
            ...DEFAULT_SETTINGS,
            useGitHostProjectAvatars: scenario.allowAvatars ?? true,
          }),
      }),
    ),
    TestClock.layer(),
  )
  const run = (afterMs = 0) =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.adjust(afterMs)
        return yield* resolveProjectIcon('/work/project')
      }).pipe(Effect.provide(layer)),
    )
  return { source, stored, run }
}

describe('resolveProjectIcon', () => {
  it('uses an icon found in the project and asks nothing else', async () => {
    const { source, run } = harness({ local: LOCAL, owner: 'acme', network: AVATAR })

    expect(await run()).toEqual({ kind: 'image', dataUrl: LOCAL })
    expect(source.readGitHubOwner).not.toHaveBeenCalled()
    expect(source.fetchAvatar).not.toHaveBeenCalled()
  })

  it('shows the owner avatar from GitHub and keeps it', async () => {
    const { source, stored, run } = harness({ owner: 'acme', network: AVATAR })

    expect(await run()).toEqual({ kind: 'image', dataUrl: AVATAR })
    expect(source.fetchAvatar).toHaveBeenCalledWith('acme')
    expect(stored.value).toEqual({ dataUrl: AVATAR, fetchedAt: 0 })
  })

  it('gives none when the remote is not on GitHub', async () => {
    const { source, run } = harness({ owner: null, network: AVATAR })

    expect(await run()).toEqual({ kind: 'none' })
    expect(source.fetchAvatar).not.toHaveBeenCalled()
  })

  it('never reads the cache or the network while the setting is off, but local icons still work', async () => {
    const off = harness({
      owner: 'acme',
      allowAvatars: false,
      network: AVATAR,
      cached: { dataUrl: AVATAR, fetchedAt: 0 },
    })

    expect(await off.run()).toEqual({ kind: 'none' })
    expect(off.source.readGitHubOwner).not.toHaveBeenCalled()
    expect(off.source.readCachedAvatar).not.toHaveBeenCalled()
    expect(off.source.fetchAvatar).not.toHaveBeenCalled()

    const local = harness({ local: LOCAL, allowAvatars: false })
    expect(await local.run()).toEqual({ kind: 'image', dataUrl: LOCAL })
  })

  describe('the 7 day cache', () => {
    it('serves a kept avatar without the network while it is under 7 days old', async () => {
      const { source, run } = harness({
        owner: 'acme',
        cached: { dataUrl: AVATAR, fetchedAt: 0 },
        network: NEWER_AVATAR,
      })

      expect(await run(PROJECT_AVATAR_TTL_MS - 1)).toEqual({ kind: 'image', dataUrl: AVATAR })
      expect(source.fetchAvatar).not.toHaveBeenCalled()
    })

    it('asks again after 7 days and keeps the new copy', async () => {
      const { source, stored, run } = harness({
        owner: 'acme',
        cached: { dataUrl: AVATAR, fetchedAt: 0 },
        network: NEWER_AVATAR,
      })

      expect(await run(7 * DAY_MS)).toEqual({ kind: 'image', dataUrl: NEWER_AVATAR })
      expect(source.fetchAvatar).toHaveBeenCalledTimes(1)
      expect(stored.value).toEqual({ dataUrl: NEWER_AVATAR, fetchedAt: 7 * DAY_MS })
    })

    it('falls back to the old copy when the network is down after 7 days', async () => {
      const { stored, run } = harness({
        owner: 'acme',
        cached: { dataUrl: AVATAR, fetchedAt: 0 },
        network: null,
      })

      expect(await run(30 * DAY_MS)).toEqual({ kind: 'image', dataUrl: AVATAR })
      expect(stored.value).toEqual({ dataUrl: AVATAR, fetchedAt: 0 })
    })

    it('gives none when the network is down and nothing is kept', async () => {
      const { stored, run } = harness({ owner: 'acme', network: null })

      expect(await run()).toEqual({ kind: 'none' })
      expect(stored.value).toBeNull()
    })
  })
})
