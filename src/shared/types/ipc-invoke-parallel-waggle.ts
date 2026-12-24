import type { LineupId, ParallelWaggleGroupId, SessionId } from './brand'
import type {
  AddParallelWaggleAttemptCommand,
  ArchiveParallelWaggleGroupCommand,
  AskOtherModelsCommand,
  CreateParallelWaggleGroupCommand,
  DetachParallelWaggleMemberCommand,
  KeepParallelWaggleMemberCommand,
  Lineup,
  LineupInput,
  ParallelWaggleDefaultLineups,
  ParallelWaggleDefaults,
  ParallelWaggleGroupSummary,
  ParallelWaggleKeepOutcome,
  ParallelWaggleOutcome,
  RenameParallelWaggleGroupCommand,
  RetryParallelWaggleAttemptCommand,
  StartParallelWaggleFusionCommand,
} from './parallel-waggle'

/**
 * Parallel Waggle (ADR 0100), answered by the Session Host. Lineups and the page-wide defaults are
 * Pi files on the Host's disk, next to the Waggle presets (ADR 0079). The group commands change
 * the Host-owned group of peer root Sessions; the window shows it from `list-groups` and the
 * `parallel-waggle-group-changed` Host event. A command a person can act on to fix is answered as
 * a `refused` outcome with a sentence, and a malformed one is rejected.
 */
export interface IpcParallelWaggleInvokeChannelMap {
  /** The user's Lineups, and with a project path the project's too (a project's wins on one id). */
  'parallel-waggle:list-lineups': {
    args: [projectPath?: string | null]
    return: Lineup[]
  }
  /** Saves a Lineup, in the project's file when a project path is given; no `id` makes a new one. */
  'parallel-waggle:save-lineup': {
    args: [lineup: LineupInput, projectPath?: string | null]
    return: Lineup
  }
  'parallel-waggle:delete-lineup': {
    args: [id: LineupId, projectPath?: string | null]
    return: undefined
  }
  'parallel-waggle:get-defaults': {
    args: []
    return: ParallelWaggleDefaults
  }
  /** Replaces the defaults and answers what was stored. */
  'parallel-waggle:set-defaults': {
    args: [defaults: ParallelWaggleDefaults]
    return: ParallelWaggleDefaults
  }
  /**
   * Which Lineup is the default: the person's own choice and, with a project path, the project's,
   * with the Lineup a run resolves to there.
   */
  'parallel-waggle:get-default-lineups': {
    args: [projectPath?: string | null]
    return: ParallelWaggleDefaultLineups
  }
  /**
   * The Sessions a member row holds, in any group and in any membership: an Attempt or Fusion of an
   * active group, and one a group keeps as history (Keep, detach, an archived or ended group). The
   * Host refuses Ask other models for each of them.
   */
  'parallel-waggle:list-held-sessions': {
    args: []
    return: SessionId[]
  }
  /** Chooses the default Lineup, the project's with a project path; `null` clears the choice. */
  'parallel-waggle:set-default-lineup': {
    args: [id: LineupId | null, projectPath?: string | null]
    return: undefined
  }
  /** Every active group, newest first. */
  'parallel-waggle:list-groups': {
    args: []
    return: ParallelWaggleGroupSummary[]
  }
  /** One active group, or null when there is none under that id. */
  'parallel-waggle:get-group': {
    args: [groupId: ParallelWaggleGroupId]
    return: ParallelWaggleGroupSummary | null
  }
  /** Creates the group and fans out its Attempts, each a root Session started with the prompt. */
  'parallel-waggle:create-group': {
    args: [command: CreateParallelWaggleGroupCommand]
    return: ParallelWaggleOutcome
  }
  /**
   * Ask other models: starts a group from an existing Session, which joins as an Attempt; each
   * model forks it just before a message of the person and gets the message again.
   */
  'parallel-waggle:ask-other-models': {
    args: [command: AskOtherModelsCommand]
    return: ParallelWaggleOutcome
  }
  'parallel-waggle:add-attempt': {
    args: [command: AddParallelWaggleAttemptCommand]
    return: ParallelWaggleOutcome
  }
  /** Starts a Fusion over the selected members; the new member's Session opens at once. */
  'parallel-waggle:start-fusion': {
    args: [command: StartParallelWaggleFusionCommand]
    return: ParallelWaggleOutcome
  }
  /** Promotes one member to an ordinary Session and archives the other active members. */
  'parallel-waggle:keep': {
    args: [command: KeepParallelWaggleMemberCommand]
    return: ParallelWaggleKeepOutcome
  }
  'parallel-waggle:archive-group': {
    args: [command: ArchiveParallelWaggleGroupCommand]
    return: ParallelWaggleOutcome
  }
  'parallel-waggle:detach-member': {
    args: [command: DetachParallelWaggleMemberCommand]
    return: ParallelWaggleOutcome
  }
  /** Sends the prompt again to an Attempt whose first Run failed before it was sent. */
  'parallel-waggle:retry-attempt': {
    args: [command: RetryParallelWaggleAttemptCommand]
    return: ParallelWaggleOutcome
  }
  /** Renames an active Parallel Waggle group. */
  'parallel-waggle:rename-group': {
    args: [command: RenameParallelWaggleGroupCommand]
    return: ParallelWaggleOutcome
  }
}
