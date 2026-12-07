import type { MachineStreamAck, MachineStreamEvent } from '@shared/types/local-session-protocol'
import type {
  TerminalActivitySnapshot,
  TerminalKey,
  TerminalSurfaceId,
} from '@shared/types/terminal'
import { terminalKeyOf } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import {
  type TerminalEventConnection,
  type TerminalEventSinkShape,
  type TerminalEventStream,
  terminalSurfaceParts,
} from '../ports/terminal-event-sink'

/** What a desktop app acknowledges once its renderer wrote a terminal output chunk. */
export type TerminalOutputAcknowledgement = Extract<
  MachineStreamAck,
  { readonly kind: 'terminal-output' }
>

interface BoundConnection {
  readonly connection: TerminalEventConnection
  /** One stream per terminal this connection's pages watch. */
  readonly streams: Map<TerminalKey, TerminalEventStream>
  activity: TerminalEventStream | null
  /** Terminals whose pages this connection is asking to reattach. */
  readonly reattaching: Set<TerminalKey>
  activitySending: boolean
  activityPending: boolean
}
/** Sends the newest activity snapshot; one that arrives meanwhile replaces the rest. */
function sendActivity(
  bound: BoundConnection,
  latest: () => TerminalActivitySnapshot | null,
  stillBound: () => boolean,
) {
  const snapshot = latest()
  if (snapshot === null) return
  if (bound.activitySending) {
    bound.activityPending = true
    return
  }
  bound.activitySending = true
  bound.activityPending = false
  const stream =
    bound.activity ??
    bound.connection.openStream({
      onClose: () => {
        bound.activity = null
      },
    })
  bound.activity = stream
  void stream.send({ kind: 'terminal-activity', event: snapshot }).finally(() => {
    bound.activitySending = false
    if (bound.activityPending && stillBound()) sendActivity(bound, latest, stillBound)
  })
}

/** The connection's stream for one terminal, opened on its first event. */
function streamFor(
  bound: BoundConnection,
  key: TerminalKey,
  acknowledgeOutput: (ack: TerminalOutputAcknowledgement) => void,
) {
  const existing = bound.streams.get(key)
  if (existing) return existing
  const stream = bound.connection.openStream({
    onAcknowledge: (ack) => {
      if (ack.kind === 'terminal-output') acknowledgeOutput(ack)
    },
    onClose: () => {
      // The key may have moved with an owner migration; drop whichever entry holds it.
      for (const [streamKey, candidate] of bound.streams) {
        if (candidate === stream) bound.streams.delete(streamKey)
      }
    },
  })
  bound.streams.set(key, stream)
  return stream
}

/** Moves each connection's stream of a terminal whose owner changed. */
function moveStreams(
  connections: Iterable<BoundConnection>,
  fromKey: TerminalKey,
  toKey: TerminalKey,
) {
  for (const bound of connections) {
    const stream = bound.streams.get(fromKey)
    if (!stream) continue
    bound.streams.delete(fromKey)
    // A destination stream already open keeps the order of events sent on it.
    if (bound.streams.has(toKey)) stream.close()
    else bound.streams.set(toKey, stream)
  }
}

/** The connections a sink reaches, and where their output acknowledgements go. */
interface SinkDelivery {
  readonly connections: ReadonlyMap<string, BoundConnection>
  readonly acknowledgeOutput: (ack: TerminalOutputAcknowledgement) => void
}

/**
 * A stream that refused a frame closed with it unsent: the pages missed that event (plan §4.1,
 * the slow reader). While the connection stays, they open the terminal again and redraw from its
 * snapshot, on a new stream. A connection that closed detaches its pages itself.
 */
function askToReattach(
  delivery: SinkDelivery,
  bound: BoundConnection,
  key: TerminalKey,
  refused: TerminalEventStream,
  terminal: { readonly ownerKey: string; readonly terminalId: string },
  pageSurfaces: readonly string[],
) {
  if (bound.streams.get(key) === refused) bound.streams.delete(key)
  refused.close()
  const stillBound = delivery.connections.get(bound.connection.connectionId) === bound
  if (!stillBound || bound.reattaching.has(key)) return
  bound.reattaching.add(key)
  const { ownerKey, terminalId } = terminal
  void streamFor(bound, key, delivery.acknowledgeOutput)
    .send({
      kind: 'terminal-event',
      event: {
        ownerKey,
        terminalId,
        event: { type: 'reattach-required' },
        surfaces: pageSurfaces,
      },
    })
    .finally(() => bound.reattaching.delete(key))
}

function deliver(
  delivery: SinkDelivery,
  bound: BoundConnection,
  key: TerminalKey,
  event: Omit<MachineStreamEvent<'terminal-event'>, 'surfaces'>,
  pageSurfaces: readonly string[],
) {
  const stream = streamFor(bound, key, delivery.acknowledgeOutput)
  return stream
    .send({ kind: 'terminal-event', event: { ...event, surfaces: pageSurfaces } })
    .then((queued) => {
      if (queued) return pageSurfaces.length
      askToReattach(delivery, bound, key, stream, event, pageSurfaces)
      return 0
    })
}

/** The pages that watch a terminal, by the connection that reaches them. */
function pagesByConnection(surfaces: ReadonlySet<TerminalSurfaceId>) {
  const pages = new Map<string, string[]>()
  for (const surfaceId of surfaces) {
    const { connectionId, pageSurface } = terminalSurfaceParts(surfaceId)
    pages.set(connectionId, [...(pages.get(connectionId) ?? []), pageSurface])
  }
  return pages
}

/**
 * The terminal event sink of the Session Host (ADR 0079): a surface is one window page of a
 * desktop app, reached over that app's machine connection. Each terminal gets one stream per
 * connection; an event names the connection's pages it is for, and the app hands it to them.
 *
 * The renderer's output acknowledgement comes back on the same stream and releases the terminal's
 * one chunk in flight, so the app holds at most one output chunk per terminal on its way to a
 * window, whatever the stream credit allows.
 */
export function makeConnectionTerminalEventSink(options: {
  readonly acknowledgeOutput: (ack: TerminalOutputAcknowledgement) => void
}) {
  const attached = new Map<TerminalKey, Set<TerminalSurfaceId>>()
  const connections = new Map<string, BoundConnection>()
  const delivery: SinkDelivery = { connections, acknowledgeOutput: options.acknowledgeOutput }
  let latestActivity: TerminalActivitySnapshot | null = null

  /** Closes a connection's stream for `key` once none of its pages watches the terminal. */
  const closeUnwatchedStream = (key: TerminalKey, connectionId: string) => {
    const surfaces = attached.get(key)
    if (
      surfaces &&
      [...surfaces].some((id) => terminalSurfaceParts(id).connectionId === connectionId)
    ) {
      return
    }
    const bound = connections.get(connectionId)
    const stream = bound?.streams.get(key)
    if (!bound || !stream) return
    bound.streams.delete(key)
    stream.close()
  }

  const publish = (bound: BoundConnection) =>
    sendActivity(
      bound,
      () => latestActivity,
      () => connections.get(bound.connection.connectionId) === bound,
    )

  const sink: TerminalEventSinkShape = {
    emit: (payload) =>
      Effect.suspend(() => {
        const key = terminalKeyOf(payload.ownerKey, payload.terminalId)
        const surfaces = attached.get(key)
        if (surfaces === undefined) return Effect.succeed(0)
        // Each send is queued now, in emit order, before any of them waits for credit.
        const deliveries: Promise<number>[] = []
        for (const [connectionId, pages] of pagesByConnection(surfaces)) {
          const bound = connections.get(connectionId)
          if (bound) deliveries.push(deliver(delivery, bound, key, payload, pages))
        }
        if (deliveries.length === 0) return Effect.succeed(0)
        return Effect.promise(() =>
          Promise.all(deliveries).then((counts) => counts.reduce((sum, count) => sum + count, 0)),
        )
      }),
    attach: (terminalKey, surfaceId) =>
      Effect.sync(() => {
        const surfaces = attached.get(terminalKey) ?? new Set<TerminalSurfaceId>()
        surfaces.add(surfaceId)
        attached.set(terminalKey, surfaces)
      }),
    detach: (terminalKey, surfaceId) =>
      Effect.sync(() => {
        const surfaces = attached.get(terminalKey)
        if (surfaces === undefined) return true
        surfaces.delete(surfaceId)
        if (surfaces.size === 0) attached.delete(terminalKey)
        closeUnwatchedStream(terminalKey, terminalSurfaceParts(surfaceId).connectionId)
        return surfaces.size === 0
      }),
    move: (fromKey, toKey) =>
      Effect.sync(() => {
        if (fromKey === toKey) return
        const source = attached.get(fromKey)
        if (source === undefined) return
        const destination = attached.get(toKey) ?? new Set<TerminalSurfaceId>()
        for (const surfaceId of source) destination.add(surfaceId)
        attached.set(toKey, destination)
        attached.delete(fromKey)
        moveStreams(connections.values(), fromKey, toKey)
      }),
    detachSurface: (surfaceId) =>
      Effect.sync(() => {
        const { connectionId } = terminalSurfaceParts(surfaceId)
        const orphaned: TerminalKey[] = []
        for (const [key, surfaces] of attached) {
          if (!surfaces.delete(surfaceId)) continue
          closeUnwatchedStream(key, connectionId)
          if (surfaces.size > 0) continue
          attached.delete(key)
          orphaned.push(key)
        }
        return orphaned
      }),
    bindConnection: (connection) =>
      Effect.sync(() => {
        if (connections.has(connection.connectionId)) return
        const bound: BoundConnection = {
          connection,
          streams: new Map(),
          activity: null,
          reattaching: new Set(),
          activitySending: false,
          activityPending: false,
        }
        connections.set(connection.connectionId, bound)
        // Its streams close with it; the service detaches its pages.
        connection.onClose(() => {
          if (connections.get(connection.connectionId) === bound) {
            connections.delete(connection.connectionId)
          }
        })
        publish(bound)
      }),
    publishActivity: (snapshot) => {
      latestActivity = snapshot
      for (const bound of connections.values()) publish(bound)
    },
  }
  return sink
}
