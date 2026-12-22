import { Context, type Effect } from 'effect'

/** Read-only Spawn-lineage facts the Hive ancestor refresh needs (ADR 0065). */
export interface HiveAncestryShape {
  /**
   * Every Spawn-lineage ancestor of a Session, nearest first, up to its Hive root; empty for a
   * root or for retired task-runner lineage, which is no Hive.
   */
  readonly ancestorsOf: (sessionId: string) => Effect.Effect<readonly string[], Error>
  /**
   * Deduplicated Spawn-lineage ancestors of any Worker that currently has a live Run or had a Run
   * updated at or after `since`. Used to resynchronize parents after missed Host events.
   */
  readonly ancestorsWithWorkerActivitySince: (
    since: number,
  ) => Effect.Effect<readonly string[], Error>
}

export class HiveAncestry extends Context.Service<HiveAncestry, HiveAncestryShape>()(
  '@openwaggle/HiveAncestry',
) {}
