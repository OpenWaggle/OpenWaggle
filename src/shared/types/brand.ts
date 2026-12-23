import { Brand } from 'effect'
import * as Schema from 'effect/Schema'

/**
 * Branded types — prevent mixing up strings that represent different things.
 * A SessionId can't accidentally be passed where a MessageId is expected.
 */
export type SessionId = string & Brand.Brand<'SessionId'>
export type PiSessionId = string & Brand.Brand<'PiSessionId'>
export type SessionNodeId = string & Brand.Brand<'SessionNodeId'>
export type SessionBranchId = string & Brand.Brand<'SessionBranchId'>
export type MessageId = string & Brand.Brand<'MessageId'>
export type ToolCallId = string & Brand.Brand<'ToolCallId'>
export type WagglePresetId = string & Brand.Brand<'WagglePresetId'>
export type LineupId = string & Brand.Brand<'LineupId'>
export type ParallelWaggleGroupId = string & Brand.Brand<'ParallelWaggleGroupId'>
export type ParallelWaggleMemberId = string & Brand.Brand<'ParallelWaggleMemberId'>
export type SupportedModelId = string & Brand.Brand<'SupportedModelId'>
export type AgentMessageId = string & Brand.Brand<'AgentMessageId'>
export type RunId = string & Brand.Brand<'RunId'>
export type FollowUpId = string & Brand.Brand<'FollowUpId'>
export type ReportId = string & Brand.Brand<'ReportId'>
export type ReportCorrelationId = string & Brand.Brand<'ReportCorrelationId'>
export type WorkspaceId = string & Brand.Brand<'WorkspaceId'>
export type DelegationId = string & Brand.Brand<'DelegationId'>
export type DerivedGrantId = string & Brand.Brand<'DerivedGrantId'>

/**
 * A filesystem path that identifies a working tree — where a session's git status,
 * diffs and mutations act. For a worktree-mode session this is the Session worktree,
 * not the opened checkout.
 *
 * Branded apart from {@link RepositoryPath} so a working-tree read or mutation cannot be
 * handed a repository path by mistake. That mix-up was a real defect: a commit went to
 * the opened checkout while a worktree session was active. The only producer is
 * `resolveSessionWorkingDir`, so a `WorkingPath` always comes from the session→tree rule.
 */
export type WorkingPath = string & Brand.Brand<'WorkingPath'>

/**
 * A filesystem path that identifies a repository — where branch lists, worktree lists and
 * remotes live. A linked worktree shares `refs/` with the primary checkout, so this data
 * is per-repository, not per session (ADR 0018).
 */
export type RepositoryPath = string & Brand.Brand<'RepositoryPath'>

/** Create branded IDs from raw strings — only used at creation boundaries */
export const SessionId = Brand.nominal<SessionId>()
export const PiSessionId = Brand.nominal<PiSessionId>()
export const SessionNodeId = Brand.nominal<SessionNodeId>()
export const SessionBranchId = Brand.nominal<SessionBranchId>()
export const MessageId = Brand.nominal<MessageId>()
export const ToolCallId = Brand.nominal<ToolCallId>()
export const WagglePresetId = Brand.nominal<WagglePresetId>()
export const LineupId = Brand.nominal<LineupId>()
export const ParallelWaggleGroupId = Brand.nominal<ParallelWaggleGroupId>()
export const ParallelWaggleMemberId = Brand.nominal<ParallelWaggleMemberId>()
export const SupportedModelId = Brand.nominal<SupportedModelId>()
export const AgentMessageId = Brand.nominal<AgentMessageId>()
export const RunId = Brand.nominal<RunId>()
export const FollowUpId = Brand.nominal<FollowUpId>()
export const ReportId = Brand.nominal<ReportId>()
export const ReportCorrelationId = Brand.nominal<ReportCorrelationId>()
export const WorkspaceId = Brand.nominal<WorkspaceId>()
export const DelegationId = Brand.nominal<DelegationId>()
export const DerivedGrantId = Brand.nominal<DerivedGrantId>()
export const WorkingPath = Brand.nominal<WorkingPath>()
export const RepositoryPath = Brand.nominal<RepositoryPath>()

/**
 * Schemas that decode a string into its branded id, so a type inferred from a schema carries the
 * brand without a cast.
 */
export const sessionIdSchema = Schema.String.pipe(Schema.fromBrand('SessionId', SessionId))
export const supportedModelIdSchema = Schema.String.pipe(
  Schema.fromBrand('SupportedModelId', SupportedModelId),
)
export const wagglePresetIdSchema = Schema.String.pipe(
  Schema.fromBrand('WagglePresetId', WagglePresetId),
)
export const messageIdSchema = Schema.String.pipe(Schema.fromBrand('MessageId', MessageId))
export const toolCallIdSchema = Schema.String.pipe(Schema.fromBrand('ToolCallId', ToolCallId))
