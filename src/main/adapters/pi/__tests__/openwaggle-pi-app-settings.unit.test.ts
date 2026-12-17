import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { describe, expect, it, vi } from 'vitest'
import {
  followPiUserAppSettingsFile,
  openWagglePiAppSettingsFrom,
  readPiUserAppSettingsFile,
} from '../openwaggle-pi-app-settings'

function settings(overrides: Partial<Settings>) {
  return { ...DEFAULT_SETTINGS, ...overrides }
}

describe('the OpenWaggle settings handed to Pi', () => {
  it("reads the user's Pi values again for settings never chosen in OpenWaggle", () => {
    let piUser: { readonly cacheWarming?: 'idle' | 'off'; readonly codemodeEnabled?: boolean } = {
      cacheWarming: 'idle',
      codemodeEnabled: false,
    }
    // Loaded while Pi said idle and no codemode.
    const loaded = settings({ cacheWarming: 'idle', codemodeEnabled: false })

    expect(openWagglePiAppSettingsFrom(loaded, () => piUser)).toEqual({
      cacheWarming: 'idle',
      codemodeEnabled: false,
    })

    // The user changes their Pi settings while OpenWaggle runs.
    piUser = { cacheWarming: 'off' }
    expect(openWagglePiAppSettingsFrom(loaded, () => piUser)).toEqual({
      cacheWarming: 'off',
      codemodeEnabled: true,
    })
  })

  it('keeps what the user chose in OpenWaggle, whatever the Pi settings say', () => {
    const chosen = settings({
      cacheWarming: 'streaming',
      codemodeEnabled: true,
      piRuntimeSettingsChosen: { cacheWarming: true, codemodeEnabled: true },
    })

    expect(
      openWagglePiAppSettingsFrom(chosen, () => ({ cacheWarming: 'idle', codemodeEnabled: false })),
    ).toEqual({ cacheWarming: 'streaming', codemodeEnabled: true })
  })
})

/**
 * The operating system's watch can take seconds to report a write while the machine is busy, and
 * on macOS it starts asynchronously: a write made before its event stream runs is never reported
 * (a Pi runtime's build reads such a change, `refreshPiUserAppSettings`). The tests write again at
 * each poll until the watch reports one.
 */
const WATCH_DELIVERY = { timeout: 10_000, interval: 200 }

describe("following the user's own Pi settings file", () => {
  it('has read the file when it resolves, and reads it again when it changes', async () => {
    const agentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-pi-app-settings-'))
    const file = path.join(agentDir, 'settings.json')
    await fs.writeFile(file, JSON.stringify({ cacheWarming: 'off' }))
    const stop = await followPiUserAppSettingsFile(agentDir)
    try {
      // Read before it resolved: a Run started now never sees OpenWaggle's defaults instead.
      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'off' })

      await vi.waitFor(async () => {
        await fs.writeFile(file, JSON.stringify({ cacheWarming: 'idle' }))
        expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'idle' })
      }, WATCH_DELIVERY)
    } finally {
      stop()
      await fs.rm(agentDir, { recursive: true, force: true })
    }
    expect(readPiUserAppSettingsFile()).toEqual({})
  })

  it('reads a settings file Pi creates after it started following the folder', async () => {
    const agentDir = path.join(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-pi-app-settings-')),
      'agent',
    )
    const stop = await followPiUserAppSettingsFile(agentDir)
    try {
      expect(readPiUserAppSettingsFile()).toEqual({})
      await vi.waitFor(async () => {
        await fs.writeFile(path.join(agentDir, 'settings.json'), '{"cacheWarming":"streaming"}')
        expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'streaming' })
      }, WATCH_DELIVERY)
    } finally {
      stop()
      await fs.rm(path.dirname(agentDir), { recursive: true, force: true })
    }
  })
})
