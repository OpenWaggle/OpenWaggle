import type {
  HOST_UI_REVISION_34_CONFIG_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_CONFIG_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/config'
import type { DrainDecisions } from './drain-decisions'

/** Package G decides each of its read-only channels here, with a comment for a refusal. */
export const CONFIG_DRAIN_DECISIONS = {} satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_CONFIG_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_CONFIG_SETTLING_CHANNELS
>
