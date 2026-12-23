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
  ['extensions:invoke', extensionWroteSettings],
  // The person's Allow of a note link scheme is saved on the way to opening the link (Q53).
  ['memory:open-note-link', (result) => isMatching({ kind: 'opened', allowed: true }, result)],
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
    const writerId = invocation.sender.id
    for (const window of rendererWindows()) {
      if (window.webContents.id !== writerId) window.webContents.send('settings:changed', null)
    }
  } catch (error) {
    logger.warn('Could not tell the other windows Settings changed', {
      channel,
      error: String(error),
    })
  }
}
