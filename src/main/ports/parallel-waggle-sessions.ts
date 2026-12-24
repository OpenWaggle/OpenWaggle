/**
 * ParallelWaggleSessions port: what the group service asks of the Session Host's own Sessions
 * (ADR 0100). A member is an ordinary root Session, so each call goes through the paths the
 * composer and `hive launch` use: the Session lifecycle's `launch`, Session Control and the
 * Session queries. The service owns the group; this owns none of it.
 */
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import type { ThinkingLevel } from '@shared/types/settings'
import type { ParallelWaggleGroupAuthority } from './parallel-waggle-group-repository'
import type { ParallelWaggleAskSource } from '../domain/parallel-waggle/parallel-waggle-ask-source'
import type { ParallelWaggleSessionFacts } from '../domain/parallel-waggle/parallel-waggle-session-facts'
import { Context, type Effect } from 'effect'

/**
 * What a call is held to: the narrowest Authorization ceiling, capabilities and scope of the callers
 * the group runs for (ADR 0106). The Session lifecycle and Session Control clamp the new Session and
 * the Run by them, as they do for the same caller on `hive launch`. Null or absent is the person,
 * held to nothing.
 */
export interface ParallelWaggleCeilingInput {
  readonly authorizationCeiling?: AgentAuthorizationMode | null
  readonly authority?: ParallelWaggleGroupAuthority | null
}

export interface ParallelWaggleLaunchInput extends ParallelWaggleCeilingInput {
  /** Names the launch: a replay with the same key returns the Session it made. */
  readonly idempotencyKey: string
  /** The project folder; null launches a Chat in a Chat folder of its own (ADR 0076). */
  readonly projectPath: string | null
  readonly workspace:
    | { readonly kind: 'worktree'; readonly baseCommit: string }
    | { readonly kind: 'shared-folder' }
    | { readonly kind: 'chat-folder' }
  readonly model: SupportedModelId
  readonly thinkingLevel: ThinkingLevel
  readonly prompt: string
  /** Unbound attachments of the caller that no other Session holds. */
  readonly attachmentIds: readonly string[]
  readonly title?: string
}

export type ParallelWaggleLaunchOutcome =
  | { readonly status: 'launched'; readonly sessionId: SessionId; readonly runId: string }
  /** The Host refused to make the Session; the sentence is for the person. */
  | { readonly status: 'refused'; readonly message: string }

export interface ParallelWaggleRestartInput extends ParallelWaggleCeilingInput {
  readonly sessionId: SessionId
  readonly prompt: string
  /** Unbound attachments of the caller that no other Session holds. */
  readonly attachmentIds: readonly string[]
  /** The model and thinking level the Run starts with; a forked Attempt has the source's until then. */
  readonly model?: SupportedModelId
  readonly thinkingLevel?: ThinkingLevel
}

/** One Attempt forked from the Session Ask other models starts from (decision 4). */
export interface ParallelWaggleForkInput extends ParallelWaggleCeilingInput {
  /** Names the fork: a replay with the same key returns the Session it made. */
  readonly idempotencyKey: string
  readonly sourceSessionId: SessionId
  /** The message the fork stops before. */
  readonly nodeId: string
  /** The commit the fork's own worktree starts from; null starts it from the project's HEAD. */
  readonly baseCommit: string | null
  /** The project folder; null forks a Chat into a Chat folder of its own. */
  readonly projectPath: string | null
  readonly title?: string
}

export type ParallelWaggleForkOutcome =
  | { readonly status: 'forked'; readonly sessionId: SessionId }
  /** The Host refused to make the fork; the sentence is for the person. */
  | { readonly status: 'refused'; readonly message: string }

export type ParallelWaggleRestartOutcome =
  | { readonly status: 'started' }
  /** The Host would not start the Run; the sentence is for the person. */
  | { readonly status: 'refused'; readonly message: string }

/**
 * How a Session's Workspace setup bears on an unstarted Attempt:
 * - `'held'`: setup still keeps a Run from starting (awaiting review or failed).
 * - `'released'`: setup had stopped for review and has since been answered, either directly on
 *   this worktree or adopted from a sibling Attempt in the same project.
 * - `'clear'`: setup is not holding a Run and was not just released from review.
 */
export type ParallelWaggleSetupState = 'held' | 'released' | 'clear'

export interface ParallelWaggleSessionsShape {
  readonly launch: (
    input: ParallelWaggleLaunchInput,
  ) => Effect.Effect<ParallelWaggleLaunchOutcome, Error>
  /** Null when the Session no longer exists. */
  readonly facts: (sessionId: SessionId) => Effect.Effect<ParallelWaggleSessionFacts | null, Error>
  /** The start of the Session's latest reply, cut to `maxChars`; null when it has none. */
  readonly lastReply: (input: {
    readonly sessionId: SessionId
    readonly maxChars: number
  }) => Effect.Effect<string | null, Error>
  /** What the Session's Runs cost since `sinceMs`, in US dollars; null when no price is known. */
  readonly costUsd: (input: {
    readonly piSessionId: string
    readonly sinceMs: number
  }) => Effect.Effect<number | null, Error>
  /** Stops the member's active Run, as the person's Stop does. */
  readonly interrupt: (input: {
    readonly sessionId: SessionId
    readonly runId: string
  }) => Effect.Effect<void, Error>
  /**
   * Whether the Session's Workspace setup keeps a Run from starting or just released it after a
   * review answer. Before it answers it takes over an approval or refusal the person already gave
   * a sibling Attempt for the same setup, so one answer covers the group.
   */
  readonly setupState: (sessionId: SessionId) => Effect.Effect<ParallelWaggleSetupState, Error>
  /**
   * Sends the prompt to a Session whose first Run failed before it held a message, as the
   * composer's Retry on a new worktree does. A Run that will not start is `refused`.
   */
  readonly restart: (
    input: ParallelWaggleRestartInput,
  ) => Effect.Effect<ParallelWaggleRestartOutcome, Error>
  /**
   * The Session Ask other models starts from, with the message to ask about; null when the
   * Session does not exist. `messageNodeId` names a message of the person, else the latest.
   */
  readonly askSource: (input: {
    readonly sessionId: SessionId
    readonly messageNodeId?: string
  }) => Effect.Effect<ParallelWaggleAskSource | null, Error>
  /**
   * Forks the source just before `nodeId` into a Session with a worktree of its own (a Chat: a
   * Chat folder of its own), as `fork --position before` does.
   */
  readonly forkBefore: (
    input: ParallelWaggleForkInput,
  ) => Effect.Effect<ParallelWaggleForkOutcome, Error>
  /** Archives the Session with its Hive Workers, as the sidebar does. */
  readonly archive: (sessionId: SessionId) => Effect.Effect<void, Error>
  /**
   * Copies attachments into `copies` sets of new unbound ones, one set per Session that will get
   * them, since an attachment binds to a single Session. `caller` attachments are the person's;
   * `retained` ones belong to the Host and do not expire, and keep a group's own prompt for the
   * Attempts added later.
   */
  readonly copyAttachments: (input: {
    readonly attachmentIds: readonly string[]
    readonly from: 'caller' | 'retained'
    readonly to: 'caller' | 'retained'
    readonly copies: number
  }) => Effect.Effect<readonly (readonly string[])[], Error>
  /** Deletes unbound attachments of `owner`; a bound one is left alone. */
  readonly discardAttachments: (input: {
    readonly attachmentIds: readonly string[]
    readonly owner: 'caller' | 'retained'
  }) => Effect.Effect<void, Error>
}

export class ParallelWaggleSessions extends Context.Service<
  ParallelWaggleSessions,
  ParallelWaggleSessionsShape
>()('@openwaggle/ParallelWaggleSessions') {}
