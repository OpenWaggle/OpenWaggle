import type { HOST_UI_REVISION_34_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS } from '@shared/types/host-ui-machine-channels/provider-sign-in'
import type { DrainDecisions } from './drain-decisions'

/** Package E decides each of its read-only channels here, with a comment for a refusal. */
export const PROVIDER_SIGN_IN_DRAIN_DECISIONS = {} satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS
>
