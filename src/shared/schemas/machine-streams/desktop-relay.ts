import { desktopRelayRequestSchema } from '../desktop-relay'

/**
 * The desktop relay's machine stream (ADR 0084): one per desktop connection that attached, carrying
 * what the Host asks the app to do on the person's desktop. `local-session-machine.ts` folds it in.
 */
export const DESKTOP_RELAY_MACHINE_STREAMS = {
  'desktop-relay-request': desktopRelayRequestSchema,
}

/** The app answers on the `desktop-relay:answer` channel; the stream needs only its credit back. */
export const DESKTOP_RELAY_MACHINE_STREAM_ACKS = [] as const
