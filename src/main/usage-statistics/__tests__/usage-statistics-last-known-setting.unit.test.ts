import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Settings } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => {
  const state: { listener?: (settings: Settings | undefined) => void } = {}
  return state
})

const fsFaults = vi.hoisted(() => ({ failRename: false }))

// The Setting is written synchronously (adapters/exit-writes), with Node's own file system.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      if (fsFaults.failRename) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      return actual.renameSync(...args)
    },
  }
})

vi.mock('../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('../../store/authoritative-settings', () => ({
  onAuthoritativeSettingsChange: (listener: (settings: Settings | undefined) => void) => {
    store.listener = listener
    listener(undefined)
    return () => undefined
  },
}))

import {
  lastKnownSettingPath,
  recordLastKnownUsageStatisticsSetting,
  usageStatisticsSettingWithoutSettings,
} from '../usage-statistics-last-known-setting'

let userData = ''
let stopRecording: (() => void) | undefined

function record() {
  stopRecording = recordLastKnownUsageStatisticsSetting(userData)
}

function publish(usageStatisticsEnabled: boolean | undefined) {
  store.listener?.(
    usageStatisticsEnabled === undefined
      ? undefined
      : fromPartial<Settings>({ usageStatisticsEnabled }),
  )
}

/** Every rename fails, as while antivirus holds the file. */
function failRenames() {
  fsFaults.failRename = true
}

function allowRenames() {
  fsFaults.failRename = false
}

/** The saved Setting, read synchronously: nothing else runs between a change and this read. */
function savedNow() {
  return JSON.parse(readFileSync(lastKnownSettingPath(userData), 'utf8'))
}

const noStore = async () => false
const withStore = async () => true

async function savedFile() {
  return JSON.parse(await readFile(lastKnownSettingPath(userData), 'utf8'))
}

describe('last known Usage statistics Setting', () => {
  beforeEach(async () => {
    userData = await mkdtemp(path.join(tmpdir(), 'openwaggle-last-known-'))
  })
  afterEach(async () => {
    stopRecording?.()
    stopRecording = undefined
    allowRenames()
    vi.useRealTimers()
    await rm(userData, { recursive: true, force: true })
  })

  it('saves the Setting before returning, so a Host that fails next still has it', async () => {
    record()
    publish(false)

    expect(savedNow()).toEqual({ usageStatisticsEnabled: false })
    expect(await usageStatisticsSettingWithoutSettings(userData, noStore)).toBe(false)
  })

  it('never leaves an earlier on behind when turning statistics off cannot be saved', async () => {
    record()
    publish(true)
    expect(savedNow()).toEqual({ usageStatisticsEnabled: true })

    failRenames()
    publish(false)

    expect(existsSync(lastKnownSettingPath(userData))).toBe(false)
    expect(await usageStatisticsSettingWithoutSettings(userData, withStore)).toBe(undefined)
  })

  it('retries a Setting it could not save until it is saved', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    failRenames()
    record()
    publish(false)
    expect(await usageStatisticsSettingWithoutSettings(userData, withStore)).toBe(undefined)

    allowRenames()
    vi.advanceTimersByTime(60_000)

    expect(savedNow()).toEqual({ usageStatisticsEnabled: false })
  })

  it('tries once more when the process exits', () => {
    const once = vi.spyOn(process, 'once')
    failRenames()
    record()
    publish(true)
    allowRenames()

    const onExit = once.mock.calls.find(([event]) => event === 'exit')?.[1]
    once.mockRestore()
    expect(onExit).toBeTypeOf('function')
    if (typeof onExit === 'function') onExit(0)

    expect(savedNow()).toEqual({ usageStatisticsEnabled: true })
  })

  it('saves the Setting each time the Session Host loads or changes it', async () => {
    record()
    publish(undefined)
    publish(false)
    expect(savedNow()).toEqual({ usageStatisticsEnabled: false })

    publish(true)
    expect(savedNow()).toEqual({ usageStatisticsEnabled: true })
    expect(await savedFile()).toEqual({ usageStatisticsEnabled: true })
    expect(await usageStatisticsSettingWithoutSettings(userData)).toBe(true)
  })

  it('reads a saved off Setting as off, even on an install that has no store', async () => {
    await mkdir(path.dirname(lastKnownSettingPath(userData)), { recursive: true })
    await writeFile(lastKnownSettingPath(userData), '{"usageStatisticsEnabled":false}')

    expect(await usageStatisticsSettingWithoutSettings(userData, noStore)).toBe(false)
  })

  it('uses the default on an install whose Session Host never kept a store', async () => {
    expect(await usageStatisticsSettingWithoutSettings(userData, noStore)).toBe(true)
    expect(await usageStatisticsSettingWithoutSettings(userData)).toBe(true)
  })

  it.each([['session-host/session-host.sqlite'], ['openwaggle.db']])(
    'is unknown without a saved Setting once %s exists',
    async (storeFile) => {
      const existing = path.join(userData, storeFile)
      await mkdir(path.dirname(existing), { recursive: true })
      await writeFile(existing, '')
      expect(await usageStatisticsSettingWithoutSettings(userData)).toBe(undefined)
    },
  )

  it('treats a corrupt file on an install with a store as unknown', async () => {
    await mkdir(path.dirname(lastKnownSettingPath(userData)), { recursive: true })
    await writeFile(lastKnownSettingPath(userData), '{"usageStatisticsEnabled":"yes"}')

    expect(await usageStatisticsSettingWithoutSettings(userData, withStore)).toBe(undefined)
  })
})
