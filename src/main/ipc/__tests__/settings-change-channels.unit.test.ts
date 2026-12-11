import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import type { SourceControlConfigureResult } from '@shared/types/source-control'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow, registerPopOutWindow } from '../../app-windows'
import type { IpcInvocation } from '../../ports/desktop-shell/ipc-transport'
import { required } from '../../test-support/required'

/*
 * The Settings event leaves through the real handlers, and the list it follows names channels a
 * window can call. `source-control:patch-settings`, a Host UI request, was on it, and
 * `source-control:configure`, the channel Settings > Source control calls, was not. The Session
 * Host answers it, and only an answer that it succeeded announces a write.
 */
const fakes = vi.hoisted(() => {
  const configured: { result: SourceControlConfigureResult } = { result: { ok: true } }
  return {
    handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
    configured,
  }
})

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) =>
      fakes.handlers.set(channel, handler),
    on: vi.fn(),
  },
}))
vi.mock('../../gui-runtime', () => ({
  runGuiEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUiRaw: async () => ({ handled: true, result: fakes.configured.result }),
}))

const { SETTINGS_WRITING_CHANNELS } = await import('../settings-change-announcement')
const { registerSourceControlHandlers } = await import('../git/source-control-handler')
const { hostHandle } = await import('../typed-ipc')

const MAIN_DIRECTORY = path.resolve(import.meta.dirname, '../..')
const REGISTRATION = /\b(?:typedHandle|hostHandle|relayingHandle)\(\s*'([^']+)'/g

/** Every channel a module under `src/main` registers with `ipcMain`, its tests left out. */
function registeredChannels() {
  const channels = new Set<string>()
  const files = readdirSync(MAIN_DIRECTORY, { recursive: true, encoding: 'utf8' })
  for (const file of files) {
    if (!file.endsWith('.ts') || file.includes('__tests__')) continue
    const source = readFileSync(path.join(MAIN_DIRECTORY, file), 'utf8')
    for (const match of source.matchAll(REGISTRATION)) channels.add(required(match[1], 'channel'))
  }
  return channels
}

let main: ReturnType<typeof fakeDesktopWindow>
let popOut: ReturnType<typeof fakeDesktopWindow>

function invoke(channel: string, ...args: unknown[]) {
  const handler = required(fakes.handlers.get(channel), `handler for ${channel}`)
  const event: IpcInvocation = { sender: main.webContents }
  return handler(event, ...args)
}

const POPPED_OUT = SessionId('popped-out')

beforeEach(() => {
  main = fakeDesktopWindow()
  popOut = fakeDesktopWindow()
  registerMainWindow(main.window)
  registerPopOutWindow(popOut.window, POPPED_OUT)
  fakes.configured.result = { ok: true }
})

// A closed window's page is destroyed, and the registry forgets it.
afterEach(() => {
  main.close()
  popOut.close()
})

describe('the channels that announce a Settings write', () => {
  it('are each registered with ipcMain', () => {
    const registered = registeredChannels()
    expect(registered.size).toBeGreaterThan(100)
    const unregistered = [...SETTINGS_WRITING_CHANNELS.keys()].filter(
      (channel) => !registered.has(channel),
    )
    expect(unregistered).toEqual([])
  })
})

describe('a Settings write through a real handler', () => {
  it('source-control:configure tells the pop-out, and not the writer', async () => {
    registerSourceControlHandlers()
    await invoke('source-control:configure', {
      kind: 'set-host-provider',
      host: 'github.com',
      provider: 'github',
    })
    expect(popOut.sent).toEqual([['settings:changed', null]])
    expect(main.sent).toEqual([])

    const refused: SourceControlConfigureResult = { ok: false, message: 'refused' }
    fakes.configured.result = refused
    popOut.sent.length = 0
    await invoke('source-control:configure', {
      kind: 'set-host-provider',
      host: 'github.com',
      provider: 'github',
    })
    expect(popOut.sent).toEqual([])
  })

  it('settings:update, forwarded to the Session Host, tells the pop-out', async () => {
    hostHandle('settings:update')
    await invoke('settings:update', { theme: 'dark' })
    expect(popOut.sent).toEqual([['settings:changed', null]])
  })

  it('a failing announcement never fails the write that went through', async () => {
    hostHandle('settings:update')
    // Its frame went as it was sent to, as a page's does while it navigates.
    popOut.close()
    popOut = fakeDesktopWindow({
      onSend: () => {
        throw new Error('Render frame was disposed before WebFrameMain could be accessed')
      },
    })
    registerPopOutWindow(popOut.window, POPPED_OUT)

    await expect(invoke('settings:update', { theme: 'dark' })).resolves.toEqual({ ok: true })
    expect(popOut.sent).toEqual([['settings:changed', null]])
  })
})
