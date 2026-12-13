import type { IpcInvokeChannel, IpcSendChannel } from '@shared/types/ipc'

/**
 * Channels the window answers before its backend is ready: its startup state, Retry, the logs
 * the Host error screen opens, and which Session is popped out, which the main process alone
 * knows and a Session route waits for. Every other request waits at the backend gate (A-F2).
 */
export const GUI_BACKEND_GATE_EXEMPT_CHANNELS: ReadonlySet<IpcInvokeChannel> = new Set([
  'app:get-startup-status',
  'app:retry-startup',
  'app:open-logs-dir',
  'app:get-logs-path',
  'session-pop-out:get-state',
])

/** Messages the window handles itself, with nothing of the backend: they never wait for it. */
export const GUI_BACKEND_GATE_EXEMPT_SEND_CHANNELS: ReadonlySet<IpcSendChannel> = new Set([
  'clipboard:write-text',
  'clipboard:write-rich-text',
])
