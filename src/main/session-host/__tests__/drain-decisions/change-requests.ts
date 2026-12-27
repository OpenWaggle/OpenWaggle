import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { HOST_UI_REVISION_41_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-41'

/** The change-request reads a draining Session Host still answers: each starts no work. */
export const CHANGE_REQUEST_DRAIN_ADMITTED: readonly HostBackedGuiChannel[] = [
  // One SQLite read of the Host's links; no provider is asked.
  'linked-change-requests:list',
  'linked-change-requests:summaries',
  // One read through the change-request service's cache; it writes nothing and starts no Run.
  'change-request:read',
  'change-requests:list',
  'change-requests:figure',
  // The Pull requests page (revision 41): a request read fresh before a write, the link records.
  ...HOST_UI_REVISION_41_READ_ONLY_CHANNELS,
]
