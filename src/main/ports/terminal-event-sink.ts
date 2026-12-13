import type { MachineStreamAck, MachineStreamData } from '@shared/types/local-session-protocol'
import type {
  TerminalActivitySnapshot,
  TerminalEventPayload,
  TerminalKey,
  TerminalSurfaceId,
} from '@shared/types/terminal'
import { Brand, Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

/**
 * What the sink needs of a desktop app's persistent machine connection (ADR 0079): streams whose
 * frames wait for the connection's credit, and the end of the connection.
 */
export interface TerminalEventConnection {
  readonly connectionId: string
  readonly openStream: (options?: {
    /** The app acknowledged something the stream's owner handles, such as written output. */
    readonly onAcknowledge?: (ack: Exclude<MachineStreamAck, { readonly kind: 'received' }>) => void
    /** Runs once when the stream ends, including when its connection closes. */
    readonly onClose?: () => void
  }) => TerminalEventStream
  /** Runs `listener` once when the connection closes; returns a function that removes it. */
  readonly onClose: (listener: () => void) => () => void
}

/** One stream to one desktop connection. */
export interface TerminalEventStream {
  readonly streamId: string
  /** True once the frame is queued for the app; false when the stream or connection closed. */
  readonly send: (data: MachineStreamData) => Promise<boolean>
  readonly close: () => void
}

const SURFACE_SEPARATOR = '/'
const TerminalSurfaceId = Brand.nominal<TerminalSurfaceId>()

/** `<connectionId>/<pageSurface>`: a page surface has no separator of its own. */
export function terminalSurfaceIdOf(connectionId: string, pageSurface: string) {
  return TerminalSurfaceId(`${connectionId}${SURFACE_SEPARATOR}${pageSurface}`)
}

export function terminalSurfaceParts(surfaceId: TerminalSurfaceId) {
  const separator = surfaceId.lastIndexOf(SURFACE_SEPARATOR)
  return {
    connectionId: surfaceId.slice(0, separator),
    pageSurface: surfaceId.slice(separator + 1),
  }
}

/**
 * Delivery boundary for live terminal runtime events.
 *
 * The terminal service owns shells and scrollback; this port owns who is
 * watching. In the Session Host a surface is one window page of a desktop app
 * connected over its machine connection (ADR 0079), and events reach it as
 * machine stream frames.
 */
export interface TerminalEventSinkShape {
  /**
   * Deliver one runtime event and return the number of surfaces whose connection accepted it.
   * It waits for the connection's stream credit, so a slow reader holds back the terminal.
   */
  readonly emit: (payload: TerminalEventPayload) => EffectType<number>
  /** Register a surface as watching one terminal. Its connection must be bound first. */
  readonly attach: (terminalKey: TerminalKey, surfaceId: TerminalSurfaceId) => EffectType<void>
  /** Drop one watcher and report whether the terminal has no watchers left. */
  readonly detach: (terminalKey: TerminalKey, surfaceId: TerminalSurfaceId) => EffectType<boolean>
  /** Move every watcher to a rekeyed terminal, merging with destination watchers. */
  readonly move: (fromKey: TerminalKey, toKey: TerminalKey) => EffectType<void>
  /** Drop a dead page and return terminal keys that lost their last watcher. */
  readonly detachSurface: (surfaceId: TerminalSurfaceId) => EffectType<readonly TerminalKey[]>
  /**
   * Lets the surfaces of one desktop connection receive events, and sends it every activity
   * snapshot from now on. Binding a connection twice does nothing.
   */
  readonly bindConnection: (connection: TerminalEventConnection) => EffectType<void>
  /** Sends the activity of every terminal to every bound connection, only the latest one. */
  readonly publishActivity: (snapshot: TerminalActivitySnapshot) => void
}

export class TerminalEventSink extends Context.Service<TerminalEventSink, TerminalEventSinkShape>()(
  '@openwaggle/TerminalEventSink',
) {}
