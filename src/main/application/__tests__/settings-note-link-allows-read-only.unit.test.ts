import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  ActiveProjectChangeService,
  type ActiveProjectChangeServiceShape,
} from '../../ports/active-project-change-service'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { updateSettingsOperation } from '../settings-operations'

// Review P1 (Q53): an Allow is saved only by the Session Host, through the question it asked. A
// settings update from a renderer could otherwise allow any scheme for any extension.
describe('a settings update that names the note link Allows', () => {
  it('writes none of them', async () => {
    const written: Partial<Settings>[] = []
    const settings = fromPartial<SettingsServiceShape>({
      get: () => Effect.succeed(DEFAULT_SETTINGS),
      update: (partial: Partial<Settings>) =>
        Effect.sync(() => {
          written.push(partial)
        }),
    })

    await Effect.runPromise(
      updateSettingsOperation({
        extensionOpenUrlSchemesAllowed: { 'memory-notebook': ['obsidian'] },
        memoryInChats: true,
      }).pipe(
        Effect.provideService(SettingsService, settings),
        Effect.provideService(
          ActiveProjectChangeService,
          fromPartial<ActiveProjectChangeServiceShape>({}),
        ),
      ),
    )

    expect(written).toContainEqual(expect.objectContaining({ memoryInChats: true }))
    expect(written.some((partial) => 'extensionOpenUrlSchemesAllowed' in partial)).toBe(false)
  })
})
