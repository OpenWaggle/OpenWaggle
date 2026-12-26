import type { IpcInvokeChannel } from './ipc'

/**
 * Pending reports ship with revision 36: the reports sent to a Session that no model request has
 * read yet, which the composer lists read-only until they are delivered.
 */
export const HOST_UI_REVISION_36_REQUIRED_CHANNELS = [
  'sessions:list-pending-reports',
] as const satisfies readonly IpcInvokeChannel[]
