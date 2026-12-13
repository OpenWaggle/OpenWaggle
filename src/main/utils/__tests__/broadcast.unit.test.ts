import { describe, expect, it } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow } from '../../app-windows'
import { broadcastToWindows } from '../broadcast'

describe('broadcastToWindows', () => {
  it('sends every argument to the main window', () => {
    const main = fakeDesktopWindow()
    registerMainWindow(main.window)

    broadcastToWindows('multi:args', 'arg1', 42, { nested: true })

    expect(main.sent).toEqual([['multi:args', 'arg1', 42, { nested: true }]])
  })

  it('sends nothing once the main window has closed', () => {
    const main = fakeDesktopWindow()
    registerMainWindow(main.window)
    main.close()

    broadcastToWindows('test:channel', 'payload')

    expect(main.sent).toEqual([])
  })
})
