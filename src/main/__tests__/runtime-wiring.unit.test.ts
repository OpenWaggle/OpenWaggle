import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import type * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import type { WaggleServicesLive } from '../adapters/waggle-services'
import { ParallelWaggleGroupMaintenance } from '../ports/parallel-waggle-group-maintenance'
import { ParallelWaggleService } from '../ports/parallel-waggle-service'
import { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
import type { ProviderService } from '../ports/provider-service'
import { standaloneParallelWaggleLive } from '../runtime-wiring'

describe("a standalone command's Parallel Waggle services", () => {
  it('answer nothing: the Session Host serves Parallel Waggle', async () => {
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const service = yield* ParallelWaggleService
        const maintenance = yield* ParallelWaggleGroupMaintenance
        const settings = yield* ParallelWaggleSettingsRepository
        yield* service.listGroups().pipe(Effect.exit)
        yield* maintenance.sweep().pipe(Effect.exit)
        return yield* settings.getDefaults()
      }).pipe(Effect.provide(standaloneParallelWaggleLive())),
    )

    expect(Exit.isFailure(exit)).toBe(true)
    expect(String(exit)).toContain('The Session Host serves Parallel Waggle')
  })
})

type LayerRequirements<L> = L extends Layer.Layer<infer _Out, infer _Error, infer R> ? R : never

describe("the Host's Waggle services", () => {
  it('take ProviderService from the runtime instead of building a second one', () => {
    // A layer that built its own would not list it, and the Host would run a second provider
    // service with its own catalog cache. This fails to compile if the requirement goes away.
    const requiresRuntimeProviderService: [ProviderService] extends [
      LayerRequirements<typeof WaggleServicesLive>,
    ]
      ? true
      : false = true
    expect(requiresRuntimeProviderService).toBe(true)
  })
})
