import type { IpcInvokeChannel } from '../ipc'

/**
 * The desktop relay's machine channels (ADR 0090): only the desktop app sends them, never a
 * window. `attach` opens the connection's relay stream, on which the Host asks the app to post a
 * notification, open a page, reveal an item, open a file in an external editor or come up on a
 * Session, each a typed action whose command line the app builds itself; `answer` reports what the
 * app did with one request.
 */
export const MACHINE_V1_DESKTOP_RELAY_CHANNELS = [
  'desktop-relay:attach',
  'desktop-relay:answer',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Both hold no background work off and run while the Host drains: a sign-in page or a notification
 * during an update still reaches the person.
 */
export const MACHINE_V1_DESKTOP_RELAY_INTERACTIVE_CHANNELS = [
  'desktop-relay:attach',
  'desktop-relay:answer',
] as const satisfies readonly (typeof MACHINE_V1_DESKTOP_RELAY_CHANNELS)[number][]
