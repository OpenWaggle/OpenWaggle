import { randomUUID } from 'node:crypto'
import type {
  DesktopRelayAction,
  DesktopRelayAnswer,
  DesktopRelayAttachment,
  DesktopRelayOutcome,
} from '@shared/schemas/desktop-relay'
import type { HostMachineConnection, HostMachineStream } from './host-machine-connection'

/** Long enough for a person's desktop to open a page or a folder; past it the Host falls back. */
export const DESKTOP_RELAY_ANSWER_TIMEOUT_MS = 15_000
/** Notifications whose clicks the Host still listens for; the oldest goes first past this. */
const MAX_NOTIFICATION_LISTENERS = 256

/**
 * What a relayed request came to: the app's own answer (`done` or `refused`), `no-app` when no
 * desktop app is attached, or `no-answer` when the app did not answer in time or went away.
 */
export type DesktopRelayResult =
  | Extract<DesktopRelayOutcome, { readonly kind: 'done' | 'refused' }>
  | { readonly kind: 'no-app' }
  | { readonly kind: 'no-answer' }

/** A posted notification's later events: the person clicked it, or the system refused it. */
export type DesktopRelayNotificationEvent = Extract<
  DesktopRelayOutcome,
  { readonly kind: 'notification-clicked' | 'notification-failed' }
>

interface Attachment {
  readonly connection: HostMachineConnection
  readonly stream: HostMachineStream
  readonly hostInstanceId: string
}

interface PendingRequest {
  readonly connectionId: string
  readonly settle: (result: DesktopRelayResult) => void
}

interface NotificationListener {
  readonly connectionId: string
  readonly notificationId: string
  readonly onEvent: (event: DesktopRelayNotificationEvent) => void
}

export interface DesktopRelayRequestOptions {
  /** For `notify`: runs on each later event of the notification the app posted. */
  readonly onNotificationEvent?: (event: DesktopRelayNotificationEvent) => void
}

/**
 * The Session Host's side of the desktop relay (ADR 0084): the desktop app attaches a stream on its
 * machine connection, the Host sends it what it needs done on the person's desktop, and the app
 * answers on `desktop-relay:answer`. The most recently attached app gets each request; only the
 * connection a request went to may answer it.
 */
export function makeDesktopRelayHub(
  options: {
    readonly answerTimeoutMs?: number
    readonly requestId?: () => string
  } = {},
) {
  const answerTimeoutMs = options.answerTimeoutMs ?? DESKTOP_RELAY_ANSWER_TIMEOUT_MS
  const requestId = options.requestId ?? randomUUID
  const attachments = new Map<string, Attachment>()
  const pending = new Map<string, PendingRequest>()
  const notifications = new Map<string, NotificationListener>()

  function detach(connectionId: string) {
    attachments.delete(connectionId)
    for (const [id, request] of [...pending]) {
      if (request.connectionId !== connectionId) continue
      pending.delete(id)
      request.settle({ kind: 'no-answer' })
    }
    for (const [id, listener] of [...notifications]) {
      if (listener.connectionId === connectionId) notifications.delete(id)
    }
  }

  function latestAttachment() {
    return [...attachments.values()].at(-1)
  }

  function listenToNotification(id: string, listener: NotificationListener) {
    for (const [other, existing] of [...notifications]) {
      if (existing.notificationId === listener.notificationId) notifications.delete(other)
    }
    notifications.set(id, listener)
    const oldest = notifications.keys().next()
    if (notifications.size > MAX_NOTIFICATION_LISTENERS && !oldest.done) {
      notifications.delete(oldest.value)
    }
  }

  function forgetNotification(notificationId: string) {
    for (const [id, listener] of [...notifications]) {
      if (listener.notificationId === notificationId) notifications.delete(id)
    }
  }

  async function send(
    attachment: Attachment,
    action: DesktopRelayAction,
    requestOptions: DesktopRelayRequestOptions,
  ) {
    const id = requestId()
    const { connectionId } = attachment.connection
    const { promise, resolve } = Promise.withResolvers<DesktopRelayResult>()
    const timer = setTimeout(() => {
      if (pending.delete(id)) resolve({ kind: 'no-answer' })
    }, answerTimeoutMs)
    pending.set(id, {
      connectionId,
      settle: (result) => {
        clearTimeout(timer)
        resolve(result)
      },
    })
    if (action.kind === 'notify' && requestOptions.onNotificationEvent) {
      listenToNotification(id, {
        connectionId,
        notificationId: action.notification.id,
        onEvent: requestOptions.onNotificationEvent,
      })
    }
    if (action.kind === 'withdraw-notification') forgetNotification(action.id)
    const queued = await attachment.stream.send({
      kind: 'desktop-relay-request',
      event: { requestId: id, hostInstanceId: attachment.hostInstanceId, action },
    })
    // The stream or its connection closed first: no app will answer this one.
    if (!queued) {
      pending.get(id)?.settle({ kind: 'no-answer' })
      pending.delete(id)
    }
    return promise
  }

  return {
    /** Opens the calling connection's relay stream, or answers the one it already has. */
    attach: (connection: HostMachineConnection, hostInstanceId: string) => {
      const existing = attachments.get(connection.connectionId)
      if (existing) {
        const attachment: DesktopRelayAttachment = {
          streamId: existing.stream.streamId,
          hostInstanceId: existing.hostInstanceId,
        }
        return attachment
      }
      const stream = connection.openStream({ onClose: () => detach(connection.connectionId) })
      attachments.set(connection.connectionId, { connection, stream, hostInstanceId })
      const attachment: DesktopRelayAttachment = { streamId: stream.streamId, hostInstanceId }
      return attachment
    },
    /** Takes the app's answer; false when no request of that connection has that id. */
    answer: (connectionId: string, answer: DesktopRelayAnswer) => {
      const { outcome } = answer
      if (outcome.kind === 'notification-clicked' || outcome.kind === 'notification-failed') {
        const listener = notifications.get(answer.requestId)
        if (listener?.connectionId !== connectionId) return false
        if (outcome.kind === 'notification-clicked') notifications.delete(answer.requestId)
        listener.onEvent(outcome)
        return true
      }
      const request = pending.get(answer.requestId)
      if (request?.connectionId !== connectionId) return false
      pending.delete(answer.requestId)
      if (outcome.kind === 'refused') notifications.delete(answer.requestId)
      request.settle(outcome)
      return true
    },
    isAttached: () => attachments.size > 0,
    /** Sends `action` to the most recently attached app and waits for its answer. */
    request: (action: DesktopRelayAction, requestOptions: DesktopRelayRequestOptions = {}) => {
      const attachment = latestAttachment()
      if (attachment) return send(attachment, action, requestOptions)
      const result: DesktopRelayResult = { kind: 'no-app' }
      return Promise.resolve(result)
    },
  }
}

export type DesktopRelayHub = ReturnType<typeof makeDesktopRelayHub>

/** The Host's one relay hub. */
export const desktopRelayHub = makeDesktopRelayHub()
