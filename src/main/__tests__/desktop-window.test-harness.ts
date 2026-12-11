import { EventEmitter } from 'node:events'
import { fromPartial } from '@total-typescript/shoehorn'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import type { RendererSurface } from '../ports/desktop-shell/renderer-surfaces'

const FIRST_WINDOW_ID = 100
let nextWindowId = FIRST_WINDOW_ID

type CloseHold = () => 'hold' | 'close'

/**
 * A window as the desktop shell hands it out, whose page records what it is sent. `close`
 * destroys the window and its page, which emits `destroyed` as Electron's `WebContents` does;
 * `requestClose` is its close button, which a hold (`holdClose`) can refuse, as Electron's
 * `close` event can be prevented.
 */
export function fakeDesktopWindow(
  options: { readonly onSend?: (args: readonly unknown[]) => void } = {},
) {
  const id = nextWindowId
  nextWindowId += 1
  const sent: (readonly unknown[])[] = []
  const holds = new Set<CloseHold>()
  let destroyed = false
  const page = Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => destroyed,
    send: (...args: unknown[]) => {
      sent.push(args)
      options.onSend?.(args)
    },
  })
  const webContents = fromPartial<RendererSurface>(page)
  // Electron's getter throws once the window is destroyed.
  const window = fromPartial<DesktopWindow>({
    id,
    get webContents() {
      if (destroyed) throw new TypeError('Object has been destroyed')
      return webContents
    },
    isDestroyed: () => destroyed,
  })
  const close = () => {
    if (destroyed) return
    destroyed = true
    holds.clear()
    page.emit('destroyed')
  }
  return {
    window,
    webContents,
    sent,
    close,
    holdClose: (hold: CloseHold) => {
      holds.add(hold)
      return () => {
        holds.delete(hold)
      }
    },
    /** Its close button: closes unless a hold keeps it open. */
    requestClose: () => {
      const held = [...holds].map((hold) => hold()).includes('hold')
      if (!held) close()
      return !held
    },
    /** How many `destroyed` listeners its page has; Node warns past ten. */
    destroyedListeners: () => page.listenerCount('destroyed'),
    /** Its renderer crashed or was killed; the window stays until it is closed. */
    crash: () => page.emit('render-process-gone'),
    /** Its page loads again, as a development build's reload of a crashed page does. */
    reload: () => page.emit('did-navigate'),
    /** Its page is destroyed and the window object stays, for state kept by page. */
    destroyPage: () => page.emit('destroyed'),
    /** The window is destroyed and its page has not said so yet: its getters throw already. */
    destroyWindowOnly: () => {
      destroyed = true
    },
  }
}
