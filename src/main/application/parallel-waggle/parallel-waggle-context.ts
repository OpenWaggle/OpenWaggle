/**
 * What the Parallel Waggle group service's parts share (ADR 0100): the ports the layer resolved,
 * the caches of what a member costs or changed, and the outcomes a command answers. The parts are
 * plain functions of this context, so no part needs the Effect environment.
 */
import type {
  ParallelWaggleDiffStats,
  ParallelWaggleGroupSummary,
  ParallelWaggleOutcome,
  ParallelWaggleRefusalCode,
  ParallelWaggleRefusedOutcome,
} from '@shared/types/parallel-waggle'
import type { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import type { ParallelWaggleAdmissionShape } from '../../ports/parallel-waggle-admission'
import type { ParallelWaggleGroupEventsShape } from '../../ports/parallel-waggle-group-events'
import type { ParallelWaggleGroupRepositoryShape } from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleSessionsShape } from '../../ports/parallel-waggle-sessions'
import type { ParallelWaggleSettingsRepositoryShape } from '../../ports/parallel-waggle-settings-repository'
import type { ParallelWaggleWorkspacesShape } from '../../ports/parallel-waggle-workspaces'

/** A cached read of something costly about a member, valid while its `key` is the same. */
export interface MemberReadCache<T> {
  readonly key: string
  readonly value: T
}

export interface ParallelWaggleContext {
  readonly repository: ParallelWaggleGroupRepositoryShape
  readonly sessions: ParallelWaggleSessionsShape
  readonly workspaces: ParallelWaggleWorkspacesShape
  readonly admission: ParallelWaggleAdmissionShape
  readonly events: ParallelWaggleGroupEventsShape
  readonly settings: ParallelWaggleSettingsRepositoryShape
  readonly now: () => number
  readonly newId: () => string
  /** Diff stats, reply excerpts and costs by member, so a refresh does not re-read what is settled. */
  readonly caches: {
    readonly diffs: Map<ParallelWaggleMemberId, MemberReadCache<ParallelWaggleDiffStats | null>>
    readonly replies: Map<ParallelWaggleMemberId, MemberReadCache<string | null>>
    readonly costs: Map<ParallelWaggleMemberId, MemberReadCache<number | null>>
    /** The summary each group last published, as JSON, so an unchanged group is not published again. */
    readonly published: Map<ParallelWaggleGroupId, string>
  }
}

export function refusal(code: ParallelWaggleRefusalCode, message: string) {
  return { status: 'refused', code, message } as const satisfies ParallelWaggleRefusedOutcome
}

export function applied(
  group: ParallelWaggleGroupSummary | null,
  createdMemberIds: readonly ParallelWaggleMemberId[],
) {
  return { status: 'applied', group, createdMemberIds } as const satisfies ParallelWaggleOutcome
}
