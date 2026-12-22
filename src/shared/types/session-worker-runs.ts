import type { AgentDefinitionLineageFacts } from './agent-definition'
import type { SessionId } from './brand'
import type { HiveNextActorLineageFacts } from './hive-next-actor'

/** What a parent Session's summary says about the Workers below it (ADR 0065). */
export interface WorkerRunLineageFacts {
  /**
   * Workers below this Session, at any depth and pinned or not, with an active or connecting Run.
   * Counted by the Host over the whole subtree; absent for a Session with no Workers.
   */
  readonly runningWorkerCount?: number
  /** When the last Run of any Worker below this Session ended, for Done below. */
  readonly workersLastRunEndedAt?: number
}

/**
 * The Workers of a Hive that its Queen's sidebar line reports (ADR 0059): live Spawn-lineage
 * Workers at any depth whose next actor is the person, and her direct Workers waiting for her.
 * The Host decides them, so the sidebar never loads a Worker to count them (ADR 0051, amended
 * 2026-12-22). They are ids, not counts, so the window can leave out a pinned Worker, whose own
 * Pinned row already shows it.
 */
export interface HiveWorkerAttention {
  readonly needYouSessionIds: readonly SessionId[]
  readonly waitingSessionIds: readonly SessionId[]
}

export interface HiveWorkerAttentionFacts {
  /** On a Hive root read for the sidebar; absent when no Worker needs the person or waits. */
  readonly workerAttention?: HiveWorkerAttention
}

/** The lineage facts a Session summary carries besides its role and parent (ADR 0059, 0065). */
export interface SessionLineageFacts
  extends
    HiveNextActorLineageFacts,
    AgentDefinitionLineageFacts,
    WorkerRunLineageFacts,
    HiveWorkerAttentionFacts {}
