import type { DesktopRelayAnswer, DesktopRelayAttachment } from '../schemas/desktop-relay'

/**
 * The desktop relay (ADR 0084): machine channels only the desktop app sends to its Session Host,
 * never a window's.
 */
export interface IpcDesktopRelayInvokeChannelMap {
  'desktop-relay:attach': { args: []; return: DesktopRelayAttachment }
  'desktop-relay:answer': { args: [answer: DesktopRelayAnswer]; return: void }
}
