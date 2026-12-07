import type {
  HOST_UI_REVISION_34_GIT_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_GIT_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/git'
import type { DrainDecisions } from './drain-decisions'

/**
 * Package C decides each of its read-only and settling channels here. The window answered every
 * Git read during a drain before revision 34, so the Host does too. Each Git child of a read is
 * bounded by `GIT_READ_CHILD_LIMIT_MS` (two minutes) and stopped `GIT_DRAIN_GRACE_MS` after the
 * drain starts; the source-control CLIs keep their one-minute timeout.
 */
export const GIT_DRAIN_DECISIONS = {
  'git:status': 'admitted',
  'git:diff': 'admitted',
  'git:branch-diff': 'admitted',
  'git:branches:list': 'admitted',
  'git:branches:validate-name': 'admitted',
  // The first step of revert all: its confirmed revert is refused while draining, so the person
  // would confirm a dialog only to be told the Host is draining.
  'git:working-tree:revert-all-candidate': 'refused',
  'git:worktrees:list': 'admitted',
  'git:worktrees:check': 'admitted',
  'git:vcs-status:local': 'admitted',
  /*
   * A `git fetch` of up to a minute under the network lock; it moves only remote-tracking refs.
   * Admitted because the Summary shows a refusal on a first load as a failed remote status (it
   * keeps the last value only on a refresh), and a drain stops the fetch after its grace.
   */
  'git:vcs-status:remote': 'admitted',
  // The first step of a stacked action: running it is refused while draining, so the person
  // would confirm a dialog only to be told the Host is draining.
  'git:stacked-action:plan': 'refused',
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
