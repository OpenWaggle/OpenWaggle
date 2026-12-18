import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const watching = vi.hoisted(() => {
  const state: {
    fail: boolean
    eventAtStart: boolean
    onEvent?: (name: string | null) => void
  } = { fail: false, eventAtStart: false }
  return state
})

vi.mock(import('../../file-watching/native-file-watch'), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    watchPathNatively: (...args: Parameters<typeof actual.watchPathNatively>) => {
      if (watching.fail) {
        throw Object.assign(new Error('ENOSPC: System limit reached'), { code: 'ENOSPC' })
      }
      watching.onEvent = args[2]
      // As macOS may: an event for the write made just before the watch started.
      if (watching.eventAtStart) queueMicrotask(() => args[2]('settings.json'))
      return { close: () => undefined, onError: () => () => undefined }
    },
  }
})

const { followPiUserAppSettingsFile, readPiUserAppSettingsFile, refreshPiUserAppSettings } =
  await import('../openwaggle-pi-app-settings')

let agentDir = ''

async function follow(initial: object) {
  agentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-pi-app-settings-watch-'))
  await fs.writeFile(path.join(agentDir, 'settings.json'), JSON.stringify(initial))
  return followPiUserAppSettingsFile(agentDir)
}

afterEach(async () => {
  watching.fail = false
  watching.eventAtStart = false
  delete watching.onEvent
  await fs.rm(agentDir, { recursive: true, force: true })
})

describe("the user's Pi settings without a working folder watch", () => {
  it('reads a changed file again when a Pi runtime is built, if the watch could not start', async () => {
    watching.fail = true
    const stop = await follow({ cacheWarming: 'off' })
    try {
      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'off' })
      await fs.writeFile(path.join(agentDir, 'settings.json'), '{"cacheWarming":"streaming","x":1}')

      await refreshPiUserAppSettings()

      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'streaming' })
    } finally {
      stop()
    }
  })

  it('reads the file again on an event that names no file, as after an overflow', async () => {
    const stop = await follow({ cacheWarming: 'idle' })
    try {
      await fs.writeFile(path.join(agentDir, 'settings.json'), '{"cacheWarming":"off"}')
      watching.onEvent?.(null)

      await vi.waitFor(() => expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'off' }))
    } finally {
      stop()
    }
  })

  it('reads again a same-size rewrite made within the same millisecond', async () => {
    watching.fail = true
    const stop = await follow({ cacheWarming: 'idle' })
    try {
      const file = path.join(agentDir, 'settings.json')
      await fs.writeFile(file, '{"cacheWarming":"idle"}')
      await refreshPiUserAppSettings()
      const before = await fs.stat(file)

      await fs.writeFile(file, '{"cacheWarming":"off" }')
      // The same inode, size and whole millisecond: only the fraction of the millisecond differs.
      const wholeMs = Math.floor(before.mtimeMs)
      const fraction = before.mtimeMs - wholeMs === 0.5 ? 0.25 : 0.5
      await fs.utimes(file, before.atime, (wholeMs + fraction) / 1000)
      const after = await fs.stat(file)
      expect([after.ino, after.size, Math.floor(after.mtimeMs)]).toEqual([
        before.ino,
        before.size,
        wholeMs,
      ])

      await refreshPiUserAppSettings()

      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'off' })
    } finally {
      stop()
    }
  })

  it('keeps what it read when nothing changed', async () => {
    const stop = await follow({ cacheWarming: 'idle' })
    try {
      await refreshPiUserAppSettings()
      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'idle' })
    } finally {
      stop()
    }
  })
})

describe("the user's Pi settings while their folder watch reports", () => {
  it('has read the file when it resolves, even when an event started a second read', async () => {
    watching.eventAtStart = true
    const stop = await follow({ cacheWarming: 'off' })
    try {
      expect(readPiUserAppSettingsFile()).toEqual({ cacheWarming: 'off' })
    } finally {
      stop()
    }
  })
})
