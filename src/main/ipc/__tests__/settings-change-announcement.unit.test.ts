import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import type { DesktopWindow } from '../../ports/desktop-shell/desktop-windows'
import type { RendererSurface } from '../../ports/desktop-shell/renderer-surfaces'

/*
 * Every channel that writes Settings tells the other renderer windows, so a theme or model changed
 * in the main window reaches the pop-out, and the other way round.
 */
const windows = vi.hoisted(() => {
  const open: { main: DesktopWindow | null; popOut: DesktopWindow | null } = {
    main: null,
    popOut: null,
  }
  return open
})

vi.mock('../../app-windows', () => ({
  rendererWindows: () => [windows.main, windows.popOut].filter((window) => window !== null),
}))

const { announceSettingsWrite, SETTINGS_WRITING_CHANNELS } =
  await import('../settings-change-announcement')

const { CAPABILITY, METHOD } = OPENWAGGLE_EXTENSION_BROKER
let main: ReturnType<typeof fakeDesktopWindow>
let popOut: ReturnType<typeof fakeDesktopWindow>
let fromMain: { readonly sender: RendererSurface }

beforeEach(() => {
  main = fakeDesktopWindow()
  popOut = fakeDesktopWindow()
  windows.main = main.window
  windows.popOut = popOut.window
  fromMain = { sender: main.webContents }
})

describe('a Settings write from one window', () => {
  it.each(
    [...SETTINGS_WRITING_CHANNELS.keys()].filter((channel) => channel !== 'extensions:invoke'),
  )('%s tells every other window, and not the writer', (channel) => {
    announceSettingsWrite(channel, fromMain, { ok: true })

    expect(popOut.sent).toEqual([['settings:changed', null]])
    expect(main.sent).toEqual([])
  })

  it('says nothing when the write was refused', () => {
    announceSettingsWrite('settings:update', fromMain, { ok: false, error: 'invalid' })

    expect(popOut.sent).toEqual([])
  })

  it('says nothing for a channel that writes no Settings', () => {
    announceSettingsWrite('sessions:get-detail', fromMain, { ok: true })

    expect(popOut.sent).toEqual([])
  })

  it('counts an extension call only when it changed Settings or chose the open project', () => {
    const call = (capability: string, method: string, ok = true) =>
      announceSettingsWrite('extensions:invoke', fromMain, { ok, value: { capability, method } })

    call(CAPABILITY.SETTINGS, METHOD.UPDATE_SETTINGS)
    call(CAPABILITY.SETTINGS, METHOD.UPDATE_SETTING)
    call(CAPABILITY.ACTIONS, METHOD.SELECT_PROJECT)
    expect(popOut.sent).toHaveLength(3)

    call(CAPABILITY.SETTINGS, METHOD.UPDATE_SETTINGS, false)
    call(CAPABILITY.ACTIONS, 'list-actions')
    expect(popOut.sent).toHaveLength(3)
  })
})
