import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_USAGE_STATISTICS_HOST_STATE } from '../../domain/usage-statistics/usage-statistics-host-state'

const harness = vi.hoisted(() => {
  const listeners = new Set<(enabled: boolean) => void>()
  return { enabled: true, listeners }
})

vi.mock('../usage-statistics-enablement', () => ({
  isUsageStatisticsEnabled: () => harness.enabled,
  currentUsageStatisticsEnablement: () =>
    harness.enabled ? { enabled: true } : { enabled: false, reason: 'setting' },
  onUsageStatisticsEnablementChange: (listener: (enabled: boolean) => void) => {
    harness.listeners.add(listener)
    return () => harness.listeners.delete(listener)
  },
}))

vi.mock('../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

import {
  guiUsageStatisticsHeardFromQuestion,
  saveGuiUsageStatisticsHeardFrom,
} from '../usage-statistics-gui-heard-from'
import {
  configureUsageStatisticsGuiRecorder,
  recordUsageStatistics,
  resetUsageStatisticsRecorderForTests,
  USAGE_STATISTICS_DIRECTORY_NAME,
} from '../usage-statistics-recorder'
import {
  decodeUsageStatisticsGuiHeardFrom,
  decodeUsageStatisticsGuiSpool,
} from '../usage-statistics-state-schema'

let userData = ''
const statisticsDirectory = () => path.join(userData, USAGE_STATISTICS_DIRECTORY_NAME)

function setEnabled(enabled: boolean) {
  harness.enabled = enabled
  for (const listener of [...harness.listeners]) listener(enabled)
}

/** Writes the Session Host's file, which the GUI only reads. */
async function writeHostInstall(
  install: Partial<typeof INITIAL_USAGE_STATISTICS_HOST_STATE.install>,
) {
  await mkdir(statisticsDirectory(), { recursive: true })
  const state = {
    ...INITIAL_USAGE_STATISTICS_HOST_STATE,
    install: { ...INITIAL_USAGE_STATISTICS_HOST_STATE.install, ...install },
  }
  await writeFile(path.join(statisticsDirectory(), 'host-state.json'), JSON.stringify(state))
}

async function savedAnswer() {
  const raw = await readFile(path.join(statisticsDirectory(), 'gui-heard-from.json'), 'utf8')
  return decodeUsageStatisticsGuiHeardFrom(JSON.parse(raw)).heardFrom
}

describe('GUI onboarding question', () => {
  beforeEach(async () => {
    userData = await mkdtemp(path.join(tmpdir(), 'openwaggle-heard-from-'))
    harness.enabled = true
    harness.listeners.clear()
  })

  afterEach(async () => {
    await resetUsageStatisticsRecorderForTests()
    await rm(userData, { recursive: true, force: true })
  })

  it('never asks in a process without the GUI recorder', async () => {
    expect(await guiUsageStatisticsHeardFromQuestion()).toBe('skip')
  })

  it('waits for the Session Host to settle the Install, then asks a new one once', async () => {
    configureUsageStatisticsGuiRecorder({ userDataDirectory: userData })
    expect(await guiUsageStatisticsHeardFromQuestion()).toBe('pending')

    await writeHostInstall({ firstSeenDay: '2026-10-01', evidenceChecked: true })
    expect(await guiUsageStatisticsHeardFromQuestion()).toBe('ask')

    await saveGuiUsageStatisticsHeardFrom('newsletter')
    expect(await savedAnswer()).toBe('newsletter')
    expect(await guiUsageStatisticsHeardFromQuestion()).toBe('skip')
  })

  it('keeps the observations file readable by a build that does not know the answer', async () => {
    await writeHostInstall({ evidenceChecked: true })
    configureUsageStatisticsGuiRecorder({ userDataDirectory: userData })
    recordUsageStatistics({ kind: 'app-opened' })
    await saveGuiUsageStatisticsHeardFrom('youtube')
    await resetUsageStatisticsRecorderForTests()

    const raw = await readFile(path.join(statisticsDirectory(), 'gui-observations.json'), 'utf8')
    expect(() => decodeUsageStatisticsGuiSpool(JSON.parse(raw))).not.toThrow()
    expect(Object.keys(JSON.parse(raw))).not.toContain('heardFrom')
  })

  it('does not ask an Install whose onboarding report was sent', async () => {
    await writeHostInstall({ evidenceChecked: true, onboardingReported: true })
    configureUsageStatisticsGuiRecorder({ userDataDirectory: userData })

    expect(await guiUsageStatisticsHeardFromQuestion()).toBe('skip')
  })

  it('saves nothing while statistics are off and deletes the answer when they turn off', async () => {
    await writeHostInstall({ evidenceChecked: true })
    configureUsageStatisticsGuiRecorder({ userDataDirectory: userData })
    await saveGuiUsageStatisticsHeardFrom('reddit')
    expect(await savedAnswer()).toBe('reddit')

    setEnabled(false)
    await resetUsageStatisticsRecorderForTests()
    expect(await savedAnswer()).toBeUndefined()

    configureUsageStatisticsGuiRecorder({ userDataDirectory: userData })
    await saveGuiUsageStatisticsHeardFrom('github')
    expect(await guiUsageStatisticsHeardFromQuestion()).toBe('skip')
    await resetUsageStatisticsRecorderForTests()
    expect(await savedAnswer()).toBeUndefined()
  })
})
