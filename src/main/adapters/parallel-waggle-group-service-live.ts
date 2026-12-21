import { Context } from 'effect'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { makeParallelWaggleGroupService } from '../application/parallel-waggle/parallel-waggle-group-service'
import type { ParallelWaggleContext } from '../application/parallel-waggle/parallel-waggle-context'
import { ParallelWaggleAdmission } from '../ports/parallel-waggle-admission'
import { ParallelWaggleGroupEvents } from '../ports/parallel-waggle-group-events'
import { ParallelWaggleGroupMaintenance } from '../ports/parallel-waggle-group-maintenance'
import { ParallelWaggleGroupRepository } from '../ports/parallel-waggle-group-repository'
import { ParallelWaggleService } from '../ports/parallel-waggle-service'
import { ParallelWaggleSessions } from '../ports/parallel-waggle-sessions'
import { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
import { ParallelWaggleWorkspaces } from '../ports/parallel-waggle-workspaces'

/** The ports the group service runs on. */
export type ParallelWaggleGroupServiceDependencies =
  | ParallelWaggleGroupRepository
  | ParallelWaggleSessions
  | ParallelWaggleWorkspaces
  | ParallelWaggleAdmission
  | ParallelWaggleGroupEvents
  | ParallelWaggleSettingsRepository

/** One service, which answers the window's commands and the Host's background upkeep (ADR 0100). */
export const ParallelWaggleGroupServiceLive: Layer.Layer<
  ParallelWaggleService | ParallelWaggleGroupMaintenance,
  never,
  ParallelWaggleGroupServiceDependencies
> = Layer.effectContext(
  Effect.gen(function* () {
    const ctx: ParallelWaggleContext = {
      repository: yield* ParallelWaggleGroupRepository,
      sessions: yield* ParallelWaggleSessions,
      workspaces: yield* ParallelWaggleWorkspaces,
      admission: yield* ParallelWaggleAdmission,
      events: yield* ParallelWaggleGroupEvents,
      settings: yield* ParallelWaggleSettingsRepository,
      now: () => Date.now(),
      newId: () => globalThis.crypto.randomUUID(),
      caches: { diffs: new Map(), replies: new Map(), costs: new Map(), published: new Map() },
    }
    const { service, maintenance } = makeParallelWaggleGroupService(ctx)
    return Context.make(ParallelWaggleService, ParallelWaggleService.of(service)).pipe(
      Context.add(ParallelWaggleGroupMaintenance, ParallelWaggleGroupMaintenance.of(maintenance)),
    )
  }),
)
