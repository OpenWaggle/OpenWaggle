import { match } from '@diegogbrisa/ts-match'
import { safeDecodeUnknown } from '@shared/schema'
import {
  type DesktopRelayAction,
  type DesktopRelayAnswer,
  type DesktopRelayAttachment,
  type DesktopRelayOutcome,
  type DesktopRelayRequest,
  desktopRelayActionSchema,
} from '@shared/schemas/desktop-relay'
import { isAllowedClientRequestUrl } from '@shared/schemas/session-host-machine-events'
import { isWorkspaceExternalEditorId } from '@shared/types/workspace-external-editor'
import { parseSessionLink, sessionLink } from '@shared/utils/session-link'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { workspaceExternalEditorDefinition } from '../adapters/workspace-external-editor'
import type { ExternalEditorOpenRequest } from '../host-shell/desktop-ui'
import { createLogger } from '../logger'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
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
export const UNKNOWN_ACTION_REFUSAL =
  'The desktop app does not know what its Session Host asked it to do; update OpenWaggle so both are the same version.'
export const UNKNOWN_EDITOR_REFUSAL =
  'The desktop app does not know the editor its Session Host asked it to open.'
export const PATH_REFUSAL =
  'The desktop app opens and reveals only an existing file or folder named by its full path.'
export const SESSION_LINK_REFUSAL =
  'The desktop app opens only a Session link for its Session Host.'

/** The app's own desktop UI the relay acts through (`desktop-ui.ts`, with its automation policy). */
export interface DesktopRelayAppUi {
  readonly openExternal: (url: string) => Promise<void>
  readonly showItemInFolder: (targetPath: string) => void
  /** Builds the editor's command line itself (`desktop-ui.ts`). */
  readonly openInExternalEditor: (request: ExternalEditorOpenRequest) => Promise<void>
  /** Starts this app's own executable, on the Session `link` names when there is one. */
  readonly openDesktopApp: (link: string | null) => Promise<void>
  readonly showNativeNotification: (
    request: SystemNotificationRequest,
    handlers: SystemNotificationHandlers,
  ) => SystemNotificationHandle | null
  readonly removeDeliveredNativeNotification: (id: string) => void
}

/**
 * Whether the Host may have the app reveal or open `target`: an absolute, normalized path with no
 * NUL that names an existing item on this computer.
 */
async function isRelayablePath(target: string) {
  if (target.includes('\0')) return false
  const path = platformPath()
  if (!path.isAbsolute(target) || path.normalize(target) !== target) return false
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* fs.exists(target).pipe(Effect.orElseSucceed(() => false))
    }),
  )
}

function refused(message: string) {
  const outcome: DesktopRelayOutcome = { kind: 'refused', message }
  return outcome
}

/**
 * Handles one request of the desktop relay (ADR 0090): checks it came on the relay stream this app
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
        if (!isAllowedClientRequestUrl(url)) return refused(PAGE_REFUSAL)
        await input.ui.openExternal(url)
        return done
      })
      .with({ kind: 'reveal' }, async ({ path }) => {
        if (!(await isRelayablePath(path))) return refused(PATH_REFUSAL)
        input.ui.showItemInFolder(path)
        return done
      })
      .with({ kind: 'open-in-editor' }, async ({ editor, path, line, column }) => {
        if (!isWorkspaceExternalEditorId(editor) || !workspaceExternalEditorDefinition(editor)) {
          return refused(UNKNOWN_EDITOR_REFUSAL)
        }
        if (!(await isRelayablePath(path))) return refused(PATH_REFUSAL)
        await input.ui.openInExternalEditor({
          editor,
          filePath: path,
          ...(line === undefined ? {} : { line }),
          ...(column === undefined ? {} : { column }),
        })
        return done
      })
      .with({ kind: 'open-desktop-app' }, async ({ link }) => {
        // The app writes the link again from the Session it names, so only that reaches the launch.
        const sessionId = link === undefined ? null : parseSessionLink(link)
        const ownLink = sessionId === null ? null : sessionLink(sessionId)
        if (link !== undefined && ownLink === null) return refused(SESSION_LINK_REFUSAL)
        await input.ui.openDesktopApp(ownLink)
        return done
      })
      .exhaustive()
  }

  /** Decodes the action the stream carried; one this app does not know is refused. */
  function performDecoded(request: DesktopRelayRequest) {
    const decoded = safeDecodeUnknown(desktopRelayActionSchema, request.action)
    if (decoded.success) return perform(request, decoded.data)
    logger.warn('Refused a desktop request this app cannot read', { kind: request.action.kind })
    return Promise.resolve(refused(UNKNOWN_ACTION_REFUSAL))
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
        outcome = await performDecoded(request)
      } catch (error) {
        outcome = { kind: 'refused', message: describeErrorForPerson(error) }
      }
    }
    await input.answer({ requestId: request.requestId, outcome })
  }
}
