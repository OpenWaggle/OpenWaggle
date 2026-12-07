import type {
  HOST_UI_REVISION_34_ATTACHMENTS_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_ATTACHMENTS_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/attachments'
import type { DrainDecisions } from './drain-decisions'

/** Package F decides each of its read-only and settling channels here. */
export const ATTACHMENTS_DRAIN_DECISIONS = {
  // An open visualization frame keeps rendering. The read only reads the file; the owner check
  // before it may finish recovering the Session's own folder from an abandoned delete, the same
  // idempotent step every read takes, and starts nothing that keeps running.
  'inline-visualization:read-source': 'admitted',
  // Letting go of a chip deletes the Host's copy and its registry entry; nothing keeps running.
  'attachments:discard': 'settles',
} as const satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_ATTACHMENTS_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_ATTACHMENTS_SETTLING_CHANNELS
>
