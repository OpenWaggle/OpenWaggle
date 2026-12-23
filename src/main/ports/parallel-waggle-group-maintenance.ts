/**
 * ParallelWaggleGroupMaintenance port: what the Host's background work asks of the group service
 * (ADR 0100): refresh a group when one of its Sessions changed, finish what a stopped Host left
 * half done, and start the automatic Fusion once every Attempt is finished. The commands the
 * window sends are `ParallelWaggleService`'s.
 */
import type { SessionId } from '@shared/types/brand'
import { Context, type Effect } from 'effect'

export interface ParallelWaggleGroupMaintenanceShape {
  /** Refreshes the group the Session belongs to, if any; false when it belongs to none. */
  readonly sessionChanged: (sessionId: SessionId) => Effect.Effect<boolean>
  /**
   * At Host start: launches members whose Session was never made, lets an automatic Fusion that
   * was claimed but never planned start again, and refreshes every active group.
   */
  readonly recover: () => Effect.Effect<void>
  /**
   * The timer's backstop: launches members still planned (a launch that failed for now), then
   * refreshes every active group that is not settled. A settled group, all its members finished,
   * is refreshed by the Session event that changes it.
   */
  readonly sweep: () => Effect.Effect<void>
}

export class ParallelWaggleGroupMaintenance extends Context.Service<
  ParallelWaggleGroupMaintenance,
  ParallelWaggleGroupMaintenanceShape
>()('@openwaggle/ParallelWaggleGroupMaintenance') {}
