import { randomUUID } from 'node:crypto'
import {
  decodeFollowUpEditHoldReference,
  decodeSessionControlMutationRequest,
} from '@shared/schemas/session-control'
import { decodeSessionQueryRequest } from '@shared/schemas/session-query'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import {
  SESSION_CONTROL_CONTRACT_VERSION,
  type SessionControlMutationRequest,
  type SessionControlMutationResponse,
} from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import { rendererSurfaces } from '../desktop-shell/renderer-surfaces'
import { systemIntegration } from '../desktop-shell/system-integration'
import { dispatchGuiSessionCommand } from '../application/gui-session-command'
import { closedWindowFollowUpEditHoldKey } from '../domain/session-control/follow-up-edit-hold-release-key'
import { isGuiRuntimeDisposed, runGuiEffect } from '../gui-runtime'
import { createLogger } from '../logger'
import {
  FollowUpEditHoldWindowLeases,
  type WindowFollowUpEditHold,
  WindowPageGenerations,
} from './follow-up-edit-hold-window-leases'
import { typedHandle } from './typed-ipc'

const logger = createLogger('session-control-ipc')

/** Rejections that mean the hold no longer exists, so the window stops renewing it. */
const HOLD_GONE_CODES: ReadonlySet<string> = new Set([
  'follow_up_not_found',
  'follow_up_not_editable',
  'follow_up_edit_not_held',
  'follow_up_edit_hold_mismatch',
])

const windowGenerations = new WindowPageGenerations((windowId, events) => {
  const contents = rendererSurfaces.fromId(windowId)
  if (!contents || contents.isDestroyed()) return false
  contents.on('did-navigate', events.pageChanged)
  contents.on('render-process-gone', events.pageChanged)
  contents.once('destroyed', events.destroyed)
  return true
})

function dispatchGuiCommand(payload: LocalSessionCommandPayload) {
  return dispatchGuiSessionCommand({
    caller: { callerId: 'gui:local-user', workingDirectory: process.cwd() },
    payload,
  })
}

function renewHold(hold: WindowFollowUpEditHold) {
  return runGuiEffect(
    dispatchGuiCommand({
      contract: 'local-ui-v1',
      request: {
        requestId: randomUUID(),
        command: { operation: 'renew-follow-up-edit-hold', ...hold },
      },
    }),
  ).then(
    (result) =>
      result.contract === 'local-ui-v1' && result.response.effect === 'follow-up-edit-hold-renewed',
  )
}

function releaseHold(hold: WindowFollowUpEditHold) {
  const key = closedWindowFollowUpEditHoldKey(hold.holdId)
  return runGuiEffect(
    dispatchGuiCommand({
      contract: 'session-control-v2',
      request: {
        contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
        requestId: key,
        idempotencyKey: key,
        command: { operation: 'queue-edit-cancel', ...hold },
      },
    }),
  ).then(() => undefined)
}

/** A window is gone for its holds when it closes, crashes, reloads, or navigates to a new page. */
function watchWindow(windowId: number, onGone: () => void) {
  const contents = rendererSurfaces.fromId(windowId)
  if (!contents || contents.isDestroyed()) {
    onGone()
    return
  }
  let gone = false
  const release = () => {
    if (gone) return
    gone = true
    contents.removeListener('did-navigate', release)
    contents.removeListener('render-process-gone', release)
    contents.removeListener('destroyed', release)
    onGone()
  }
  contents.on('did-navigate', release)
  contents.on('render-process-gone', release)
  contents.on('destroyed', release)
}

const windowLeases = new FollowUpEditHoldWindowLeases({
  renew: renewHold,
  release: releaseHold,
  watchWindow,
  onError: (message, error) => logger.warn(message, { error: String(error) }),
  quitting: isGuiRuntimeDisposed,
})

/** Binds the Follow-up edit holds a window begins to that window (ADR 0044). */
function trackFollowUpEditHold(
  window: { readonly windowId: number; readonly generation: number | undefined },
  request: SessionControlMutationRequest,
  response: SessionControlMutationResponse,
) {
  const { command } = request
  const { outcome } = response
  if (command.operation === 'queue-edit-begin' && outcome.effect === 'follow-up-edit-held') {
    const hold = {
      sessionId: outcome.sessionId,
      followUpId: outcome.followUpId,
      holdId: outcome.holdId,
    }
    if (windowGenerations.isCurrent(window.windowId, window.generation)) {
      windowLeases.track(window.windowId, hold)
    } else {
      void releaseHold(hold).catch((error: unknown) =>
        logger.warn('A Follow-up edit begun by a closed window could not be released', {
          error: String(error),
        }),
      )
    }
    return
  }
  if (command.operation !== 'queue-edit-save' && command.operation !== 'queue-edit-cancel') return
  if (outcome.effect !== 'rejected' || HOLD_GONE_CODES.has(outcome.code)) {
    windowLeases.forget(command.holdId)
  }
}

/**
 * A closing Session pop-out's Follow-up edit holds are parked here, renewed until the composer
 * that takes the edit with the drafts adopts them; released with the pop-out's page, the edit
 * would end before it arrived.
 */
export function parkFollowUpEditHolds(fromWindowId: number) {
  windowLeases.park(fromWindowId)
}

/**
 * The parked holds of a Session the user archived or deleted, or that is gone, end; or only
 * `holdId`, which no draft names any more.
 */
export function releaseParkedFollowUpEditHolds(sessionId: string, holdId?: string) {
  void windowLeases.releaseParked(sessionId, holdId)
}

/**
 * The page a window shows now: what it returns is true while the window still shows that page,
 * not one it has loaded since, nor once it is gone.
 */
export function windowPageCheck(windowId: number) {
  const generation = windowGenerations.snapshot(windowId)
  return () => windowGenerations.isCurrent(windowId, generation)
}

/**
 * A main window took a Session's returned drafts: its parked holds go to that window's page, unless
 * the page that read them is gone (`samePage`).
 */
export function handOverParkedFollowUpEditHolds(
  toWindowId: number,
  sessionId: string,
  adoptHoldId: string | undefined,
  samePage: () => boolean,
) {
  void windowLeases.handOverParked(toWindowId, sessionId, adoptHoldId, samePage)
}

export function registerSessionControlHandlers() {
  // Timers may fire late after a sleep; renew at once so an open edit keeps its hold.
  systemIntegration.onResume(() => {
    void windowLeases.renewAll()
  })
  typedHandle('session-control:mutate', (event, rawRequest) =>
    Effect.gen(function* () {
      const request = decodeSessionControlMutationRequest(rawRequest)
      const window = {
        windowId: event.sender.id,
        generation:
          request.command.operation === 'queue-edit-begin'
            ? windowGenerations.snapshot(event.sender.id)
            : undefined,
      }
      const result = yield* dispatchGuiCommand({ contract: 'session-control-v2', request })
      if (result.contract !== 'session-control-v2') {
        return yield* Effect.die(new Error('Session Control returned the wrong contract.'))
      }
      trackFollowUpEditHold(window, request, result.response)
      return result.response
    }),
  )

  typedHandle('session-control:adopt-follow-up-edit', (event, rawHold) =>
    Effect.promise(() => {
      const hold = decodeFollowUpEditHoldReference(rawHold)
      const windowId = event.sender.id
      const generation = windowGenerations.snapshot(windowId)
      return windowLeases
        .adopt(windowId, hold, () => windowGenerations.isCurrent(windowId, generation))
        .catch((error: unknown) => {
          // Not adopted: the window that holds it keeps renewing it, or its lease expires.
          logger.warn('A Follow-up edit hold could not be adopted', { error: String(error) })
          return false
        })
    }),
  )

  typedHandle('session-control:query', (_event, rawRequest) =>
    Effect.gen(function* () {
      const request = decodeSessionQueryRequest(rawRequest)
      const result = yield* dispatchGuiCommand({ contract: 'session-query-v2', request })
      if (result.contract !== 'session-query-v2') {
        return yield* Effect.die(new Error('Session query returned the wrong contract.'))
      }
      return result.response
    }),
  )
}
