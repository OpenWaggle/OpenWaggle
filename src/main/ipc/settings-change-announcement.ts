import { isMatching, P } from '@openwaggle/ts-match'
import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import type { IpcInvokeChannel } from '@shared/types/ipc'
import { rendererWindows } from '../app-windows'
import { createLogger } from '../logger'
import type { RendererSurface } from '../ports/desktop-shell/renderer-surfaces'

const logger = createLogger('settings-change')

const { CAPABILITY, METHOD } = OPENWAGGLE_EXTENSION_BROKER

/** A write answers `{ ok: false }` when it was refused; anything else went through. */
function succeeded(result: unknown) {
  return !isMatching({ ok: false }, result)
}

/** An extension changed Settings, or chose the open project (`extension-broker-preferences.ts`). */
function extensionWroteSettings(result: unknown) {
  return (
    isMatching(
      {
        ok: true,
        value: {
          capability: CAPABILITY.SETTINGS,
          method: P.union(METHOD.UPDATE_SETTINGS, METHOD.UPDATE_SETTING),
        },
      },
      result,
    ) ||
    isMatching(
      { ok: true, value: { capability: CAPABILITY.ACTIONS, method: METHOD.SELECT_PROJECT } },
      result,
    )
  )
}

/**
 * Every renderer channel that writes Settings, and whether a result means it did. A channel that
 * starts writing Settings belongs here, or a change made in one window never reaches the other
 * (`docs/specs/session-pop-out.md`, "State shared between windows"). Each is an `ipcMain` channel:
 * a Host UI request a handler makes on the way, as `source-control:patch-settings` is for
 * `source-control:configure`, never reaches this layer.
 */
export const SETTINGS_WRITING_CHANNELS: ReadonlyMap<
  IpcInvokeChannel,
  (result: unknown) => boolean
> = new Map<IpcInvokeChannel, (result: unknown) => boolean>([
  ['settings:update', succeeded],
  ['settings:set-enabled-models', succeeded],
  ['skills:set-enabled', succeeded],
  ['agent-definitions:set-enabled', succeeded],
  ['project-config:set-preferences', succeeded],
  ['project-config:remove-project-model', succeeded],
  ['desktop-notifications:request-permission', succeeded],
  ['browser-preview:guided-import-cookies', succeeded],
  ['source-control:configure', succeeded],
  [
    'change-requests:repository-clone',
    (result) =>
      isMatching({ ok: true }, result) ||
      isMatching({ status: P.union('started', 'work-on-refused') }, result),
  ],
  ['extensions:invoke', extensionWroteSettings],
  // `memory:open-note-link` announces its Allow itself, since the open after it can still fail.
  ['memory:revoke-note-link-scheme', (result) => isMatching({ kind: 'revoked' }, result)],
  // Uninstalling a package, or removing it through the package workflow, forgets its note link
  // Allows. Either throws when it fails, so an answer means it went through. No preload method
  // calls `extensions:apply-package-remove` today, but its window handler is registered, so a
  // call through it announces the write like an uninstall.
  ['extensions:uninstall', succeeded],
  ['extensions:apply-package-remove', succeeded],
])

/**
 * After a renderer channel answered: when it wrote Settings, tells every other renderer window to
 * re-read them. The window that wrote already shows its change, and a re-read there could land
 * between two of its own writes and show the older one for a moment.
 */
export function announceSettingsWrite(
  channel: IpcInvokeChannel,
  invocation: { readonly sender: RendererSurface },
  result: unknown,
) {
  // Runs inside every answer: a failure here is logged, and never turns a write that went through
  // into a rejected call.
  try {
    const wrote = SETTINGS_WRITING_CHANNELS.get(channel)
    if (wrote === undefined || !wrote(result)) return
    tellOtherWindows(invocation.sender)
  } catch (error) {
    logger.warn('Could not tell the other windows Settings changed', {
      channel,
      error: String(error),
    })
  }
}

function tellOtherWindows(writer: RendererSurface) {
  for (const window of rendererWindows()) {
    if (window.webContents.id !== writer.id) window.webContents.send('settings:changed', null)
  }
}

/**
 * Tells every window but `writer` that Settings changed, for a handler that wrote them on the way
 * and may still fail after (the Allow of a note link, saved before the window opens the link).
 */
export function announceSettingsChanged(writer: RendererSurface) {
  try {
    tellOtherWindows(writer)
  } catch (error) {
    logger.warn('Could not tell the other windows Settings changed', { error: String(error) })
  }
}
