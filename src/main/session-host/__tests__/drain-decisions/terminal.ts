import type {
  HOST_UI_REVISION_34_TERMINAL_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_TERMINAL_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/terminal'
import type { DrainDecisions } from './drain-decisions'

/** Package B decides each of its read-only channels here, with a comment for a refusal. */
export const TERMINAL_DRAIN_DECISIONS = {} satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_TERMINAL_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_TERMINAL_SETTLING_CHANNELS
>
