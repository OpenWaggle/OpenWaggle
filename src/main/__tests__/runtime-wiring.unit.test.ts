import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { describe, expect, it } from 'vitest'
import { ParallelWaggleGroupMaintenance } from '../ports/parallel-waggle-group-maintenance'
import { ParallelWaggleService } from '../ports/parallel-waggle-service'
import { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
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
