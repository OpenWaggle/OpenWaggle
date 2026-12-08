import type {
  HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_WORKSPACE_FILES_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/workspace-files'
import type { DrainDecisions } from './drain-decisions'

/**
 * Package D decides each of its read-only and settling channels here. An update can wait hours
 * for a Run to end, and the person keeps reading and editing files meanwhile, so every read is
 * admitted: each one answers once and leaves nothing running.
 */
export const WORKSPACE_FILES_DRAIN_DECISIONS = {
  // The file name index is one folder walk, kept 30 s, that ends with the answer.
  'workspace-files:search': 'admitted',
  'composer:file-suggest': 'admitted',
  // Reads files of at most 1 MiB until it has the result limit; a newer search or a cancel ends
  // it, and it ends with its answer.
  'workspace-files:search-content': 'admitted',
  'workspace-files:read': 'admitted',
  'workspace-files:read-with-encoding': 'admitted',
  'workspace-files:read-page': 'admitted',
  // Ends a content search already running.
  'workspace-files:cancel-content-search': 'settles',
  // Saving an open file writes one file of at most 1 MiB and starts nothing.
  'workspace-files:write': 'settles',
  'workspace-files:apply-document-edits': 'settles',
  // One short change in the tree each, which starts nothing.
  'workspace-files:create-entry': 'settles',
  'workspace-files:move-entry': 'settles',
  'workspace-files:trash-entry': 'settles',
} as const satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_WORKSPACE_FILES_SETTLING_CHANNELS
>
