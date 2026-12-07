import type {
  HOST_UI_REVISION_34_GIT_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_GIT_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/git'
import type { DrainDecisions } from './drain-decisions'

/** Package C decides each of its read-only channels here, with a comment for a refusal. */
export const GIT_DRAIN_DECISIONS = {} satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_GIT_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_GIT_SETTLING_CHANNELS
>
