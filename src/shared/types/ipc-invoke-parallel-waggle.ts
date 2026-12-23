import type { LineupId, ParallelWaggleGroupId } from './brand'
import type {
  AddParallelWaggleAttemptCommand,
  ArchiveParallelWaggleGroupCommand,
  CreateParallelWaggleGroupCommand,
  DetachParallelWaggleMemberCommand,
  KeepParallelWaggleMemberCommand,
  Lineup,
  LineupInput,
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
