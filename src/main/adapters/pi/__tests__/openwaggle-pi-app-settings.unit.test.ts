import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  followPiUserAppSettingsFile,
  openWagglePiAppSettingsFrom,
  readPiUserAppSettingsFile,
} from '../openwaggle-pi-app-settings'

/** Called with each event the real folder watch reports, after the module under test took it. */
const reported = vi.hoisted(() => new Set<(name: string | null) => void>())
vi.mock(import('../../file-watching/native-file-watch'), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    watchPathNatively: (...[path, options, onEvent]: Parameters<typeof actual.watchPathNatively>) =>
      actual.watchPathNatively(path, options, (name) => {
        onEvent(name)
        for (const listener of reported) listener(name)
      }),
  }
})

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

/** How often a test writes the file again, or looks at what was read, while it waits. */
const POLL_MS = 200
const SETTINGS_FILE_NAME = 'settings.json'

/**
 * Writes `text` to `file` in one step, and again every `POLL_MS` until the folder watch reports
 * it. The operating system's watch can take a minute to report a write while the machine is busy
 * (a test waits for its event, with no deadline but the test's), and on macOS it starts
 * asynchronously: a write made before its event stream runs is never reported (a Pi runtime's
 * build reads such a change, `refreshPiUserAppSettings`).
 */
async function writeUntilReported(file: string, text: string) {
  const write = async () => {
    const written = `${file}.${globalThis.crypto.randomUUID()}.tmp`
    await fs.writeFile(written, text)
    await fs.rename(written, file)
  }
  const watched = new Promise<void>((resolve) => {
    const listener = (name: string | null) => {
      if (name !== null && path.basename(name) !== SETTINGS_FILE_NAME) return
      reported.delete(listener)
      resolve()
    }
    reported.add(listener)
  })
  await write()
  // A write still going when the test ends finds no folder: nothing to report then.
  const again = setInterval(() => void write().catch(() => undefined), POLL_MS)
  onTestFinished(() => clearInterval(again))
  await watched.finally(() => clearInterval(again))
}

/**
 * Waits until the module read `expected`, after the watch reported the write: the read it started
 * then. No deadline but the test's, as a busy machine can make it slow.
 */
async function readUntil(expected: object) {
  while (JSON.stringify(readPiUserAppSettingsFile()) !== JSON.stringify(expected)) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}

describe("following the user's own Pi settings file", () => {
  it('has read the file when it resolves, and reads it again when it changes', async () => {
    const agentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-pi-app-settings-'))
    const file = path.join(agentDir, 'settings.json')
    await fs.writeFile(file, JSON.stringify({ cacheWarming: 'off' }))
    const stop = await followPiUserAppSettingsFile(agentDir)
    try {
      // Read before it resolved: a Run started now never sees OpenWaggle's defaults instead.
      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'off' })

      await writeUntilReported(file, JSON.stringify({ cacheWarming: 'idle' }))
      await readUntil({ cacheWarming: 'idle' })

      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'idle' })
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
      const file = path.join(agentDir, SETTINGS_FILE_NAME)
      await writeUntilReported(file, '{"cacheWarming":"streaming"}')
      await readUntil({ cacheWarming: 'streaming' })

      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'streaming' })
    } finally {
      stop()
      await fs.rm(path.dirname(agentDir), { recursive: true, force: true })
    }
  })
})
