import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow, registerPopOutWindow } from '../../app-windows'
import type { RendererSurface } from '../../ports/desktop-shell/renderer-surfaces'
import {
  announceSettingsChanged,
  announceSettingsWrite,
  SETTINGS_WRITING_CHANNELS,
} from '../settings-change-announcement'

/*
 * Every channel that writes Settings tells the other renderer windows, so a theme or model changed
 * in the main window reaches the pop-out, and the other way round.
 */
const { CAPABILITY, METHOD } = OPENWAGGLE_EXTENSION_BROKER
let main: ReturnType<typeof fakeDesktopWindow>
let popOut: ReturnType<typeof fakeDesktopWindow>
let fromMain: { readonly sender: RendererSurface }

beforeEach(() => {
  main = fakeDesktopWindow()
  popOut = fakeDesktopWindow()
  registerMainWindow(main.window)
  registerPopOutWindow(popOut.window, SessionId('popped-out'))
  fromMain = { sender: main.webContents }
})

// A closed window's page is destroyed, and the registry forgets it.
afterEach(() => {
  main.close()
  popOut.close()
})

describe('a Settings write from one window', () => {
  it.each(
    [...SETTINGS_WRITING_CHANNELS.keys()].filter(
      (channel) => channel !== 'extensions:invoke' && channel !== 'memory:revoke-note-link-scheme',
    ),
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

  it('counts a Take back of a note link Allow only when there was one to take back', () => {
    announceSettingsWrite('memory:revoke-note-link-scheme', fromMain, { kind: 'unchanged' })
    expect(popOut.sent).toEqual([])

    announceSettingsWrite('memory:revoke-note-link-scheme', fromMain, { kind: 'revoked' })
    expect(popOut.sent).toEqual([['settings:changed', null]])
  })

  it('tells the other windows of a write a handler made on the way', () => {
    announceSettingsChanged(main.webContents)

    expect(popOut.sent).toEqual([['settings:changed', null]])
    expect(main.sent).toEqual([])
  })
})
