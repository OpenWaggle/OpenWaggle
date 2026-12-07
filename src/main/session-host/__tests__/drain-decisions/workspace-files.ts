import type {
  HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_WORKSPACE_FILES_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/workspace-files'
import type { DrainDecisions } from './drain-decisions'

/** Package D decides each of its read-only channels here, with a comment for a refusal. */
export const WORKSPACE_FILES_DRAIN_DECISIONS = {} satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_WORKSPACE_FILES_SETTLING_CHANNELS
>
