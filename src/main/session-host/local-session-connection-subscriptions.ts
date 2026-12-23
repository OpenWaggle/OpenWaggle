import type { SessionHostEventCursor } from '@shared/types/session-host-event'
import { acquireSubscriptionLiveness } from '../application/desktop-notifications/desktop-app-presence'
import type { LocalSessionAdmissionGate } from './local-session-admission-gate'
import { localSessionErrorFrameCode } from './local-session-error-frame'
import { createLocalSessionEventAdmissionFilter } from './local-session-event-admission'
import type { LocalSessionEventCursorProjection } from './local-session-event-cursor-projection'
import type { LocalSessionOutboundSendOptions } from './local-session-outbound-writer'
import { subscriptionLimitReached } from './local-session-resource-policy'
import type {
  AuthenticatedLocalSessionCaller,
  LocalSessionServerDependencies,
} from './local-session-server'
import {
  type ActiveLocalSessionSubscription,
  type LocalSessionSubscriptionPumpFrame,
  localSessionEventIsDenied,
  pumpLocalSessionSubscription,
  serializedSubscriptionEventFrame,
} from './local-session-subscription-pump'

/**
 * Subscription frames are written bounded by this so normal events and control frames bypass the
 * 72 MiB reservation and global encoder turn; larger frames discard their unreserved buffer and
 * fall back to waiting for room under `encoderTurn`.
 */
const SUBSCRIPTION_FRAME_MAX_BYTES = 1024 * 1024

interface LocalSessionConnectionSubscriptionsInput {
  readonly dependencies: LocalSessionServerDependencies
  readonly admission: LocalSessionAdmissionGate
  readonly cursorProjection: LocalSessionEventCursorProjection
  readonly caller: () => AuthenticatedLocalSessionCaller | null
  readonly negotiatedRevision: () => number | null
  readonly closed: () => boolean
  readonly send: (frame: unknown, options?: LocalSessionOutboundSendOptions) => Promise<void>
  readonly connectionFailed: () => void
}

export class LocalSessionConnectionSubscriptions {
  private readonly subscriptions = new Map<string, ActiveLocalSessionSubscription>()
  private readonly provisionals = new Set<() => void>()

  private readonly input: LocalSessionConnectionSubscriptionsInput

  constructor(input: LocalSessionConnectionSubscriptionsInput) {
    this.input = input
  }

  async subscribe(
    requestId: string,
    cursor?: SessionHostEventCursor,
    sessionIds?: readonly string[],
  ) {
    if (await this.connectionLimitReached(requestId)) return
    while (!this.input.closed()) {
      await this.input.admission.waitUntilReady()
      if (await this.subscribeWhenReady(requestId, cursor, sessionIds)) return
    }
  }

  private async subscribeWhenReady(
    requestId: string,
    cursor?: SessionHostEventCursor,
    sessionIds?: readonly string[],
  ) {
    const releaseAdmissionReader = this.input.admission.acquireReader(this.input.closed())
    if (!releaseAdmissionReader) return false
    let releaseBudget: (() => void) | undefined
    let releaseLiveness: (() => void) | undefined
    let provisionalSubscription: ActiveLocalSessionSubscription['subscription'] | undefined
    const releaseProvisional = () => {
      provisionalSubscription?.close()
      provisionalSubscription = undefined
      releaseBudget?.()
      releaseBudget = undefined
    }
    try {
      const caller = this.input.caller()
      if (!caller) return true
      const admissionEpoch = this.input.admission.currentEpoch()
      const cursorResolution = cursor
        ? this.input.cursorProjection.resolve(caller, cursor)
        : {
            status: 'ready' as const,
            cursor: this.input.cursorProjection.bindReplayCursor(
              caller,
              this.input.dependencies.eventHub.cursor(),
            ),
          }
      if (cursorResolution.status === 'resync-required') {
        await this.sendResync(requestId, cursorResolution.reason, cursorResolution.cursor)
        return true
      }
      releaseBudget = this.input.dependencies.subscriptionBudget?.reserve()
      if (!releaseBudget) {
        await this.sendLimitReached(requestId)
        return true
      }
      const result = this.input.dependencies.eventHub.subscribeAfter(
        cursorResolution.cursor,
        createLocalSessionEventAdmissionFilter(
          () => (this.input.admission.isFenced() ? null : this.input.caller()),
          sessionIds,
          this.input.negotiatedRevision() ?? undefined,
        ),
        { advanceFilteredCursor: true },
      )
      if (result.status === 'resync-required') {
        await this.sendResync(
          requestId,
          result.reason,
          this.input.cursorProjection.expose(caller, result.cursor),
        )
        return true
      }
      provisionalSubscription = result.subscription
      this.provisionals.add(releaseProvisional)
      const activeRuns = await this.authorizedActiveRuns(caller, cursor, sessionIds)
      if (
        this.input.closed() ||
        this.input.admission.isFenced() ||
        admissionEpoch !== this.input.admission.currentEpoch()
      ) {
        return false
      }
      const subscriptionId = globalThis.crypto.randomUUID()
      releaseLiveness = acquireSubscriptionLiveness(this.input.dependencies, caller, sessionIds)
      const active = {
        subscription: result.subscription,
        releaseLiveness,
        releaseBudget,
      } satisfies ActiveLocalSessionSubscription
      this.subscriptions.set(subscriptionId, active)
      releaseBudget = undefined
      releaseLiveness = undefined
      provisionalSubscription = undefined
      this.provisionals.delete(releaseProvisional)
      const exposedCursor = this.input.cursorProjection.expose(caller, cursorResolution.cursor)
      const subscribed = {
        kind: 'subscribed',
        requestId,
        subscriptionId,
        cursor: exposedCursor,
        ...(activeRuns ? { activeRuns } : {}),
      }
      await this.sendBounded(subscribed, 'subscription:subscribed')
      void this.pump(subscriptionId, active)
      return true
    } finally {
      this.provisionals.delete(releaseProvisional)
      releaseProvisional()
      releaseLiveness?.()
      releaseBudget?.()
      releaseAdmissionReader()
    }
  }

  private async authorizedActiveRuns(
    caller: AuthenticatedLocalSessionCaller,
    cursor?: SessionHostEventCursor,
    sessionIds?: readonly string[],
  ) {
    if (cursor) return
    const requested = sessionIds && sessionIds.length > 0 ? new Set(sessionIds) : undefined
    const snapshots = (this.input.dependencies.snapshotActiveRuns?.() ?? []).filter(
      (snapshot) => !requested || requested.has(snapshot.sessionId),
    )
    const authorization = await Promise.all(
      snapshots.map(async (snapshot) => ({
        snapshot,
        authorized: (await this.input.dependencies.authorizeActiveRun?.(caller, snapshot)) ?? true,
      })),
    )
    return authorization.filter((entry) => entry.authorized).map((entry) => entry.snapshot)
  }

  private async connectionLimitReached(requestId: string) {
    if (!subscriptionLimitReached(this.input.dependencies, this.subscriptions.size)) return false
    await this.sendLimitReached(requestId)
    return true
  }

  private sendBounded(frame: unknown, label: string) {
    return this.input.send(frame, { maxBytes: SUBSCRIPTION_FRAME_MAX_BYTES, label })
  }

  private sendResync(requestId: string, reason: string, cursor: SessionHostEventCursor) {
    return this.sendBounded(
      { kind: 'resync-required', requestId, reason, cursor },
      'subscription:resync-required',
    )
  }

  private sendLimitReached(requestId: string) {
    const message = 'The Local Session subscription limit was reached.'
    return this.sendBounded(
      {
        kind: 'error',
        requestId,
        ...localSessionErrorFrameCode('subscription_limit_exceeded'),
        message,
        retryable: true,
      },
      'subscription:error',
    )
  }

  async unsubscribe(requestId: string, subscriptionId: string) {
    const active = this.subscriptions.get(subscriptionId)
    if (active) {
      this.subscriptions.delete(subscriptionId)
      this.releaseActive(active)
    }
    await this.sendBounded(
      { kind: 'unsubscribed', requestId, subscriptionId },
      'subscription:unsubscribed',
    )
  }

  close() {
    for (const release of this.provisionals) release()
    this.provisionals.clear()
    for (const active of this.subscriptions.values()) this.releaseActive(active)
    this.subscriptions.clear()
  }

  private releaseActive(active: ActiveLocalSessionSubscription) {
    active.subscription.close()
    active.releaseLiveness()
    active.releaseBudget()
  }

  requireResync() {
    for (const active of this.subscriptions.values()) {
      active.subscription.requireResync('cursor-expired')
    }
  }

  private async sendFrame(subscriptionId: string, frame: LocalSessionSubscriptionPumpFrame) {
    if (frame.kind === 'subscription-closed') {
      if (this.input.caller()) {
        await this.sendBounded({ ...frame, subscriptionId }, 'subscription:closed')
      }
      return
    }
    if (frame.kind === 'resync-required') {
      await this.sendLiveResync(subscriptionId, frame)
      return
    }
    const release = this.input.admission.acquireReader(this.input.closed())
    if (!release) return
    try {
      const caller = this.input.caller()
      if (!caller || this.input.admission.isFenced()) return
      if (frame.kind === 'cursor-advanced') {
        const cursor = this.input.cursorProjection.expose(caller, frame.cursor)
        await this.sendBounded(
          { kind: 'cursor-advanced', subscriptionId, cursor },
          'subscription:cursor-advanced',
        )
        return
      }
      const denied = await localSessionEventIsDenied(
        caller,
        this.input.dependencies.authorizeEvent,
        frame.event,
      )
      if (denied) return
      const event = this.input.cursorProjection.exposeEvent(caller, frame.event)
      await this.sendBounded(
        serializedSubscriptionEventFrame(subscriptionId, event),
        `event:${frame.event.payload.kind}`,
      )
    } finally {
      release()
    }
  }

  private async sendLiveResync(
    subscriptionId: string,
    frame: Extract<LocalSessionSubscriptionPumpFrame, { readonly kind: 'resync-required' }>,
  ): Promise<void> {
    if (this.input.closed()) return
    await this.input.admission.waitUntilReady()
    const release = this.input.admission.acquireReader(this.input.closed())
    if (!release) return this.sendLiveResync(subscriptionId, frame)
    try {
      const caller = this.input.caller()
      if (!caller) return
      const cursor = this.input.cursorProjection.expose(caller, frame.cursor)
      await this.sendBounded({ ...frame, subscriptionId, cursor }, 'subscription:resync-required')
    } finally {
      release()
    }
  }

  private async pump(subscriptionId: string, active: ActiveLocalSessionSubscription) {
    try {
      await pumpLocalSessionSubscription({
        subscription: active.subscription,
        active: () => this.subscriptions.get(subscriptionId) === active,
        closed: this.input.closed,
        eventIsDenied: () => Promise.resolve(false),
        send: (frame) => this.sendFrame(subscriptionId, frame),
      })
    } catch {
      this.input.connectionFailed()
    } finally {
      if (this.subscriptions.get(subscriptionId) === active) {
        this.subscriptions.delete(subscriptionId)
      }
      this.releaseActive(active)
    }
  }
}
