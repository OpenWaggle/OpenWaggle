import { match } from '@diegogbrisa/ts-match'
import type { DesktopRelayAction } from '@shared/schemas/desktop-relay'
import { workspaceExternalEditorLabel } from '@shared/types/workspace-external-editor'
import type {
  DesktopRelayNotificationEvent,
  DesktopRelayRequestOptions,
  DesktopRelayResult,
} from '../../application/desktop-relay'
import { HostDesktopUiUnavailableError, type HostDesktopUiShape } from '../../host-shell/desktop-ui'
import { createLogger } from '../../logger'

const logger = createLogger('session-host/desktop-ui')

/** The desktop relay as the Host's desktop UI uses it (`desktopRelayHub`). */
export interface NodeHostDesktopRelay {
  readonly isAttached: () => boolean
  readonly request: (
    action: DesktopRelayAction,
    options?: DesktopRelayRequestOptions,
  ) => Promise<DesktopRelayResult>
}

/**
 * What the persistent Host log keeps of a printed link: its origin and path and the names of its
 * query parameters, never their values or the fragment, which carry a sign-in's state, PKCE
 * challenge, authorization code or device and user codes.
 */
function loggedLink(url: string) {
  if (!URL.canParse(url)) return { page: 'not a URL' }
  const parsed = new URL(url)
  return {
    page: `${parsed.origin}${parsed.pathname}`,
    queryNames: [...new Set(parsed.searchParams.keys())],
  }
}

/** The sentence a refused reveal or editor start gives the person, from what the relay answered. */
function refusal(result: Exclude<DesktopRelayResult, { readonly kind: 'done' }>, what: string) {
  return match(result)
    .with({ kind: 'refused' }, ({ message }) => message)
    .with(
      { kind: 'no-app' },
      () =>
        `The Session Host cannot ${what} without the desktop app; open OpenWaggle and try again.`,
    )
    .with(
      { kind: 'no-answer' },
      () => `The desktop app did not answer when asked to ${what}; try again.`,
    )
    .exhaustive()
}

async function relayOrRefuse(
  relay: NodeHostDesktopRelay,
  action: DesktopRelayAction,
  what: string,
) {
  const result = await relay.request(action)
  if (result.kind !== 'done') throw new HostDesktopUiUnavailableError(refusal(result, what))
}

/**
 * The desktop UI of a Host outside the desktop shell (ADR 0090). It asks the desktop app attached
 * to it to act, over the desktop relay, and never runs an operating system command itself. With no
 * app attached, or one that refuses: a page the Host's work needs, such as an MCP sign-in, is
 * printed (in full to the Host's standard error, without its query values to the Host log) and
 * refused with the page in the error, so the caller hands the link to the person rather than
 * reporting it opened; a notification shows nothing; revealing an item, opening an editor or
 * bringing up the app is refused with a sentence that says why.
 */
export function makeNodeHostDesktopUi(input: {
  readonly writeStandardError: (text: string) => void
  readonly relay: NodeHostDesktopRelay
}) {
  const { relay } = input
  // The full link goes to standard error only: the log keeps what `loggedLink` leaves of it.
  const printLink = (url: string) => {
    logger.info('Printed a link to open', loggedLink(url))
    input.writeStandardError(`Open this link to continue: ${url}\n`)
  }
  const desktopUi: HostDesktopUiShape = {
    openExternal: async (url) => {
      const result = await relay.request({ kind: 'open-url', url })
      if (result.kind === 'done') return
      if (result.kind === 'refused') {
        logger.info('The desktop app did not open a page', { reason: result.message })
      }
      printLink(url)
      throw new HostDesktopUiUnavailableError(refusal(result, 'open a page'), { url })
    },
    showItemInFolder: (targetPath) =>
      relayOrRefuse(relay, { kind: 'reveal', path: targetPath }, 'show a file in its folder'),
    openInExternalEditor: ({ editor, filePath, line, column }) =>
      relayOrRefuse(
        relay,
        {
          kind: 'open-in-editor',
          editor,
          path: filePath,
          ...(line === undefined ? {} : { line }),
          ...(column === undefined ? {} : { column }),
        },
        `open ${workspaceExternalEditorLabel(editor)}`,
      ),
    openDesktopApp: (link) =>
      relayOrRefuse(
        relay,
        { kind: 'open-desktop-app', ...(link === null ? {} : { link }) },
        'show a Session in the desktop app',
      ),
    showNativeNotification: (notification, handlers = {}) => {
      if (!relay.isAttached()) return null
      const onNotificationEvent = (event: DesktopRelayNotificationEvent) => {
        if (event.kind === 'notification-clicked') handlers.onClick?.()
        else handlers.onFailed?.(event.error)
      }
      void relay
        .request({ kind: 'notify', notification }, { onNotificationEvent })
        .then((result) => {
          if (result.kind === 'done') handlers.onShow?.()
          else handlers.onFailed?.(refusal(result, 'post a notification'))
        })
      return {
        close: () => {
          void relay.request({ kind: 'withdraw-notification', id: notification.id })
        },
      }
    },
    removeDeliveredNativeNotification: (id) => {
      if (relay.isAttached()) void relay.request({ kind: 'withdraw-notification', id })
    },
  }
  return desktopUi
}
