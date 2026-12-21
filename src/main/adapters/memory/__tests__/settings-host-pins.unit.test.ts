import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import type { SettingsServiceShape } from '../../../services/settings-service'
import { settingsHostPins } from '../memory-providers-live'

/** A Settings store whose read takes a moment, as a real one does, so a lost update shows. */
function slowSettings() {
  let stored: Settings = DEFAULT_SETTINGS
  const settings: SettingsServiceShape = fromPartial({
    get: () =>
      Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5))).pipe(
        Effect.map(() => stored),
      ),
    update: (partial: Partial<Settings>) =>
      Effect.sync(() => {
        stored = { ...stored, ...partial }
        return stored
      }),
  })
  return { settings, pins: () => stored.memoryProviderPins }
}

describe('the Host pins kept in the Settings (ADR 0097)', () => {
  it('keeps every pin when several are written at once', async () => {
    const { settings, pins } = slowSettings()
    const host = settingsHostPins(settings)

    await Effect.runPromise(
      Effect.all(
        ['a', 'b', 'c', 'd', 'e'].map((id) => host.write('ext:v/x', PERSONAL_NOTES, id, 'always')),
        { concurrency: 'unbounded' },
      ),
    )

    expect(pins()).toEqual({
      'ext:v/x': { personal: { a: 'always', b: 'always', c: 'always', d: 'always', e: 'always' } },
    })
  })

  it('forgets the pins of notes the provider no longer holds, and nothing else', async () => {
    const { settings, pins } = slowSettings()
    const host = settingsHostPins(settings)
    await Effect.runPromise(
      Effect.all([
        host.write('ext:v/x', PERSONAL_NOTES, 'kept', 'always'),
        host.write('ext:v/x', PERSONAL_NOTES, 'lost', 'always'),
        host.write('ext:v/x', { kind: 'project', projectPath: '/p' }, 'other-set', 'always'),
        host.write('ext:v/y', PERSONAL_NOTES, 'other-provider', 'always'),
      ]),
    )

    await Effect.runPromise(host.prune('ext:v/x', PERSONAL_NOTES, new Set(['kept'])))

    expect(pins()).toEqual({
      'ext:v/x': { personal: { kept: 'always' }, 'project:/p': { 'other-set': 'always' } },
      'ext:v/y': { personal: { 'other-provider': 'always' } },
    })
  })

  it('drops the empty set and provider, and leaves the Setting alone when nothing is stale', async () => {
    const { settings, pins } = slowSettings()
    const host = settingsHostPins(settings)
    await Effect.runPromise(host.write('ext:v/x', PERSONAL_NOTES, 'lost', 'always'))
    await Effect.runPromise(host.prune('ext:v/x', PERSONAL_NOTES, new Set(['lost'])))
    expect(pins()).toEqual({ 'ext:v/x': { personal: { lost: 'always' } } })

    await Effect.runPromise(host.prune('ext:v/x', PERSONAL_NOTES, new Set()))

    expect(pins()).toEqual({})
  })
})
