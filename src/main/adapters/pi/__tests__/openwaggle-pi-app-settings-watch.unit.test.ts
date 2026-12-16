import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const watching = vi.hoisted(() => {
  const state: { fail: boolean; onEvent?: (name: string | null) => void } = {
    fail: false,
  }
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
