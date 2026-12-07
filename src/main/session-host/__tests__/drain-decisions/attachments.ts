import type {
  HOST_UI_REVISION_34_ATTACHMENTS_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_ATTACHMENTS_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/attachments'
import type { DrainDecisions } from './drain-decisions'

/** Package F decides each of its read-only channels here, with a comment for a refusal. */
export const ATTACHMENTS_DRAIN_DECISIONS = {} satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_ATTACHMENTS_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_ATTACHMENTS_SETTLING_CHANNELS
>
