import { match } from '@diegogbrisa/ts-match'
import type {
  DesktopRelayAction,
  DesktopRelayAnswer,
  DesktopRelayAttachment,
  DesktopRelayOutcome,
  DesktopRelayRequest,
} from '@shared/schemas/desktop-relay'
import { isAllowedClientRequestUrl } from '@shared/schemas/session-host-machine-events'
import { createLogger } from '../logger'
import type {
  SystemNotificationHandle,
  SystemNotificationHandlers,
  SystemNotificationRequest,
} from '../ports/desktop-shell/system-notifications'
import { describeErrorForPerson } from '../utils/describe-error'

const logger = createLogger('session-host/desktop-relay')

export const NOT_OWN_HOST_REFUSAL = "This request did not come from this app's own Session Host."
export const PAGE_REFUSAL =
  'The desktop app opens only https pages and sign-in pages on this computer for its Session Host.'
export const NOTIFICATIONS_OFF_REFUSAL = 'This computer shows no notifications from OpenWaggle.'

/** The app's own desktop UI the relay acts through (`desktop-ui.ts`, with its automation policy). */
export interface DesktopRelayAppUi {
  readonly openExternal: (url: string) => Promise<void>
  readonly showItemInFolder: (targetPath: string) => void
  readonly launchExternalApplication: (command: string, args: readonly string[]) => Promise<void>
  readonly showNativeNotification: (
    request: SystemNotificationRequest,
    handlers: SystemNotificationHandlers,
  ) => SystemNotificationHandle | null
  readonly removeDeliveredNativeNotification: (id: string) => void
}

/**
 * Handles one request of the desktop relay (ADR 0084): checks it came on the relay stream this app
 * attached, from the Host instance that answered the attach, and does it with the app's own
 * desktop UI. Every request gets one answer; a posted notification answers again when clicked or
 * refused by the system.
 */
export function makeDesktopRelayHandler(input: {
  readonly ui: DesktopRelayAppUi
  /** The relay stream this app attached and its Host; null while not attached. */
  readonly attachment: () => Promise<DesktopRelayAttachment | null>
  readonly answer: (answer: DesktopRelayAnswer) => Promise<void>
}) {
  const shown = new Map<string, SystemNotificationHandle>()

  function notify(request: DesktopRelayRequest, notification: SystemNotificationRequest) {
    const later = (outcome: DesktopRelayOutcome) =>
      void input.answer({ requestId: request.requestId, outcome })
    shown.get(notification.id)?.close()
    const handle = input.ui.showNativeNotification(notification, {
      onClick: () => {
        shown.delete(notification.id)
        later({ kind: 'notification-clicked' })
      },
      onFailed: (error) => later({ kind: 'notification-failed', error }),
    })
    if (!handle) {
      shown.delete(notification.id)
      const outcome: DesktopRelayOutcome = { kind: 'refused', message: NOTIFICATIONS_OFF_REFUSAL }
      return outcome
    }
    shown.set(notification.id, handle)
    const outcome: DesktopRelayOutcome = { kind: 'done' }
    return outcome
  }

  async function perform(request: DesktopRelayRequest, action: DesktopRelayAction) {
    const done: DesktopRelayOutcome = { kind: 'done' }
    return match(action)
      .with({ kind: 'notify' }, ({ notification }) =>
        Promise.resolve(notify(request, notification)),
      )
      .with({ kind: 'withdraw-notification' }, ({ id }) => {
        shown.get(id)?.close()
        shown.delete(id)
        input.ui.removeDeliveredNativeNotification(id)
        return Promise.resolve(done)
      })
      .with({ kind: 'open-url' }, async ({ url }) => {
        if (!isAllowedClientRequestUrl(url)) {
          const outcome: DesktopRelayOutcome = { kind: 'refused', message: PAGE_REFUSAL }
          return outcome
        }
        await input.ui.openExternal(url)
        return done
      })
      .with({ kind: 'reveal' }, ({ path }) => {
        input.ui.showItemInFolder(path)
        return Promise.resolve(done)
      })
      .with({ kind: 'launch' }, async ({ command, args }) => {
        await input.ui.launchExternalApplication(command, args)
        return done
      })
      .exhaustive()
  }

  return async (streamId: string, request: DesktopRelayRequest) => {
    const attachment = await input.attachment()
    let outcome: DesktopRelayOutcome
    if (attachment?.streamId !== streamId || attachment.hostInstanceId !== request.hostInstanceId) {
      logger.warn('Refused a desktop request that did not come from its own Session Host', {
        kind: request.action.kind,
      })
      outcome = { kind: 'refused', message: NOT_OWN_HOST_REFUSAL }
    } else {
      try {
        outcome = await perform(request, request.action)
      } catch (error) {
        outcome = { kind: 'refused', message: describeErrorForPerson(error) }
      }
    }
    await input.answer({ requestId: request.requestId, outcome })
  }
}
