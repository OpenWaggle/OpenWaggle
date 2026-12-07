import type {
  HOST_UI_REVISION_34_GIT_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_GIT_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/git'
import type { DrainDecisions } from './drain-decisions'

/**
 * Package C decides each of its read-only and settling channels here. The window answered every
 * Git read during a drain before revision 34, so the Host does too: each is one Git or
 * source-control read bounded by Git's own timeouts, not a walk of many trees.
 */
export const GIT_DRAIN_DECISIONS = {
  'git:status': 'admitted',
  'git:diff': 'admitted',
  'git:branch-diff': 'admitted',
  'git:branches:list': 'admitted',
  'git:branches:validate-name': 'admitted',
  // Reads HEAD, the status and each changed file's lstat; the revert itself is not admitted.
  'git:working-tree:revert-all-candidate': 'admitted',
  'git:worktrees:list': 'admitted',
  'git:worktrees:check': 'admitted',
  'git:vcs-status:local': 'admitted',
  // A timed `git fetch` under the network lock: it moves only remote-tracking refs, safe to repeat.
  'git:vcs-status:remote': 'admitted',
  // Reads the branch and push destination; running the action is not admitted.
  'git:stacked-action:plan': 'admitted',
  'git:change-request:preflight': 'admitted',
  'git:change-request:list': 'admitted',
  'source-control:hosts': 'admitted',
  'source-control:open-destination': 'admitted',
  // Cancelling a running stacked action ends work that holds the drain open.
  'git:stacked-action:cancel': 'settles',
} as const satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_GIT_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_GIT_SETTLING_CHANNELS
>
