import { EventEmitter } from 'node:events'
import { fromPartial } from '@total-typescript/shoehorn'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import type { RendererSurface } from '../ports/desktop-shell/renderer-surfaces'

const FIRST_WINDOW_ID = 100
let nextWindowId = FIRST_WINDOW_ID

/**
 * A window as the desktop shell hands it out, whose page records what it is sent. `close` destroys
 * the window and its page, which emits `destroyed` as Electron's `WebContents` does.
 */
export function fakeDesktopWindow() {
  const id = nextWindowId
  nextWindowId += 1
  const sent: (readonly unknown[])[] = []
  let destroyed = false
  const page = Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => destroyed,
    send: (...args: unknown[]) => {
      sent.push(args)
    },
  })
  const webContents = fromPartial<RendererSurface>(page)
  const window = fromPartial<DesktopWindow>({ id, webContents, isDestroyed: () => destroyed })
  return {
    window,
    webContents,
    sent,
    close: () => {
      destroyed = true
      page.emit('destroyed')
    },
  }
}
