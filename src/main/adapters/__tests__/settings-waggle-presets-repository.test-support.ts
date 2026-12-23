import { SupportedModelId, WagglePresetId } from '@shared/types/brand'
import type { WagglePreset } from '@shared/types/waggle'
import * as Effect from 'effect/Effect'
import {
  WagglePresetsRepository,
  type WagglePresetsRepositoryShape,
} from '../../ports/waggle-presets-repository'
import { SettingsWagglePresetsRepositoryLive } from '../settings-waggle-presets-repository'

export function createPreset(input: {
  readonly id: string
  readonly name: string
  readonly updatedAt?: number
}) {
  return {
    id: WagglePresetId(input.id),
    name: input.name,
    description: `${input.name} preset`,
    config: {
      mode: 'sequential',
      agents: [
        {
          label: 'Architect',
          model: SupportedModelId('openai/gpt-5.4'),
          roleDescription: 'Plans the implementation',
          color: 'blue',
        },
        {
          label: 'Reviewer',
          model: SupportedModelId('anthropic/claude-sonnet-4-5'),
          roleDescription: 'Reviews the implementation',
          color: 'amber',
        },
      ],
      stop: { stopEarlyOnAgreement: true, maxTurns: 8 },
    },
    isBuiltIn: false,
    createdAt: 100,
    updatedAt: input.updatedAt ?? 100,
  } satisfies WagglePreset
}

export function runWithRepository<A>(
  useRepository: (repository: WagglePresetsRepositoryShape) => Effect.Effect<A>,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* WagglePresetsRepository
      return yield* useRepository(repository)
    }).pipe(Effect.provide(SettingsWagglePresetsRepositoryLive)),
  )
}
