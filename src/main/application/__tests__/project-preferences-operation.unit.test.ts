import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveMode: vi.fn(),
  setPreferences: vi.fn(),
}))

vi.mock('../../config/project-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../config/project-config')>()
  return { ...actual, setProjectPreferences: mocks.setPreferences }
})

vi.mock('../../utils/project-path-validation', async () => {
  const EffectModule = await import('effect/Effect')
  return {
    validateProjectPath: (projectPath: string | null) => EffectModule.succeed(projectPath),
    validateRequiredProjectPath: (projectPath: string | null) =>
      EffectModule.succeed(projectPath ?? ''),
  }
})

vi.mock('../agent-authorization-mode', () => ({
  resolveEffectiveAuthorizationMode: mocks.resolveMode,
}))

import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { SettingsService } from '../../services/settings-service'
import {
  clearAgentLoopInteractionBrokerForTests,
  listPendingAgentLoopInteractions,
  requestAgentLoopInteraction,
} from '../agent-loop-interaction-broker'
import {
  getProjectPreferencesOperation,
  setProjectPreferencesOperation,
} from '../project-preferences-operation'

async function writeLegacyModelFile(projectPath: string) {
  await fs.mkdir(path.join(projectPath, '.openwaggle'), { recursive: true })
  await fs.writeFile(
    path.join(projectPath, '.openwaggle', 'settings.json'),
    JSON.stringify({ preferences: { model: 'legacy/file' } }),
    'utf-8',
  )
}

describe('Host-backed project preferences', () => {
  let storedModels: Record<string, string>
  let updates: { selectedModelsByProject?: Record<string, string> }[]
  let projectModelWrites: [string, string | null][] | undefined
  let projectPath: string

  function makeService() {
    return {
      get: () =>
        Effect.succeed({ ...DEFAULT_SETTINGS, selectedModelsByProject: { ...storedModels } }),
      update: (partial: Partial<Settings>) =>
        Effect.sync(() => {
          updates.push(partial)
          if (partial.selectedModelsByProject) storedModels = partial.selectedModelsByProject
        }),
      ...(projectModelWrites
        ? {
            setProjectModel: (writtenPath: string, model: string | null) =>
              Effect.sync(() => {
                projectModelWrites?.push([writtenPath, model])
              }),
          }
        : {}),
      initialize: () => Effect.succeed(undefined),
      flushForTests: () => Effect.succeed(undefined),
    }
  }

  const run = (effect: Effect.Effect<unknown, unknown, SettingsService>) =>
    Effect.runPromise(effect.pipe(Effect.provideService(SettingsService, makeService())))

  beforeEach(() => {
    clearAgentLoopInteractionBrokerForTests()
    mocks.resolveMode.mockReset().mockResolvedValue('ask-for-approval')
    mocks.setPreferences.mockReset().mockResolvedValue(undefined)
    storedModels = {}
    updates = []
    projectModelWrites = undefined
    projectPath = '/project'
  })

  afterEach(async () => {
    if (projectPath.startsWith(os.tmpdir())) {
      await fs.rm(projectPath, { recursive: true, force: true })
    }
  })

  it('settles authoritative pending prompts after enabling full access', async () => {
    const authorization = (sessionId: SessionId) =>
      requestAgentLoopInteraction({
        interaction: {
          interactionId: `authorize-${sessionId}`,
          sessionId,
          runId: 'run-1',
          kind: 'confirm',
          source: 'pi-ui',
          createdAt: 1,
          title: 'Allow?',
          message: 'Allow the tool call?',
          purpose: 'authorization',
        },
        onEvent: () => undefined,
      })
    const fullAccess = SessionId('full-access-session')
    const asking = SessionId('asking-session')
    mocks.resolveMode.mockImplementation((sessionId: SessionId) =>
      Promise.resolve(sessionId === fullAccess ? 'yolo' : 'ask-for-approval'),
    )
    const granted = authorization(fullAccess)
    void authorization(asking)

    await run(setProjectPreferencesOperation('/project', { authorizationMode: 'yolo' }))

    expect(mocks.setPreferences).toHaveBeenCalledWith('/project', {
      authorizationMode: 'yolo',
    })
    await expect(granted).resolves.toEqual({ kind: 'confirm', accepted: true })
    expect(listPendingAgentLoopInteractions()).toMatchObject([{ sessionId: asking }])
  })

  it('stores the personal default in the app settings DB, never in the project file', async () => {
    storedModels = { '/other': 'other/provider' }

    await run(
      setProjectPreferencesOperation('/project', { personalDefaultModel: 'openai/gpt-4.1' }),
    )

    expect(updates).toEqual([
      { selectedModelsByProject: { '/other': 'other/provider', '/project': 'openai/gpt-4.1' } },
    ])
    expect(mocks.setPreferences).not.toHaveBeenCalled()
  })

  it('uses the dedicated queue-safe project model writer when the service provides one', async () => {
    projectModelWrites = []

    await run(
      setProjectPreferencesOperation('/project', { personalDefaultModel: 'openai/gpt-4.1' }),
    )

    expect(projectModelWrites).toEqual([['/project', 'openai/gpt-4.1']])
    expect(updates).toEqual([])
  })

  it('never stores a thinking level as a project preference', async () => {
    await expect(
      run(setProjectPreferencesOperation('/project', { thinkingLevel: 'high' })),
    ).resolves.toBe('/project')

    expect(updates).toEqual([])
    expect(mocks.setPreferences).not.toHaveBeenCalled()
  })

  it('clears the personal default by removing its entry', async () => {
    storedModels = { '/project': 'openai/gpt-4.1', '/other': 'other/provider' }

    await run(setProjectPreferencesOperation('/project', { personalDefaultModel: null }))

    expect(updates).toEqual([{ selectedModelsByProject: { '/other': 'other/provider' } }])
  })

  it('refuses a personal default that is not a provider/model reference', async () => {
    await expect(
      run(setProjectPreferencesOperation('/project', { personalDefaultModel: 'gpt-4.1' })),
    ).rejects.toThrow('provider/model')
    expect(updates).toEqual([])
  })

  it('writes the shared default into the project file and clears it again', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-shared-default-'))
    await fs.mkdir(path.join(projectPath, '.openwaggle'), { recursive: true })
    const settingsFile = path.join(projectPath, '.openwaggle', 'settings.json')
    await fs.writeFile(settingsFile, JSON.stringify({ providers: { openai: false } }), 'utf-8')

    await run(
      setProjectPreferencesOperation(projectPath, { sharedDefaultModel: 'anthropic/claude' }),
    )
    expect(JSON.parse(await fs.readFile(settingsFile, 'utf-8'))).toEqual({
      providers: { openai: false },
      defaultModel: 'anthropic/claude',
    })

    await run(setProjectPreferencesOperation(projectPath, { sharedDefaultModel: null }))
    expect(JSON.parse(await fs.readFile(settingsFile, 'utf-8'))).toEqual({
      providers: { openai: false },
    })
    // A shared default never lands in the personal store.
    expect(updates).toEqual([])
  })

  it('neither migrates nor keeps a legacy preferences.model on an unrelated write', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-legacy-model-'))
    await writeLegacyModelFile(projectPath)

    await run(
      setProjectPreferencesOperation(projectPath, { authorizationMode: 'ask-for-approval' }),
    )

    // ADR 0073: the upgrade is a clean slate, so the retired value never becomes a default.
    expect(storedModels).toEqual({})
    expect(updates).toEqual([])
    expect(mocks.setPreferences).toHaveBeenCalledWith(projectPath, {
      authorizationMode: 'ask-for-approval',
    })
  })
})

describe('getProjectPreferencesOperation', () => {
  let storedModels: Record<string, string>
  let projectPath: string

  const run = (rawProjectPath: unknown) =>
    Effect.runPromise(
      getProjectPreferencesOperation(rawProjectPath).pipe(
        Effect.provideService(SettingsService, {
          get: () =>
            Effect.succeed({
              ...DEFAULT_SETTINGS,
              selectedModelsByProject: { ...storedModels },
            }),
          update: () => Effect.succeed(undefined),
          initialize: () => Effect.succeed(undefined),
          flushForTests: () => Effect.succeed(undefined),
        }),
      ),
    )

  const writeSettingsFile = async (preferences: unknown) => {
    await fs.mkdir(path.join(projectPath, '.openwaggle'), { recursive: true })
    await fs.writeFile(
      path.join(projectPath, '.openwaggle', 'settings.json'),
      JSON.stringify({ preferences }),
      'utf-8',
    )
  }

  beforeEach(async () => {
    storedModels = {}
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-project-prefs-'))
  })

  afterEach(async () => {
    await fs.rm(projectPath, { recursive: true, force: true })
  })

  it('returns the personal and shared defaults beside the provider scope', async () => {
    storedModels = { [projectPath]: 'openai/personal' }
    await fs.mkdir(path.join(projectPath, '.openwaggle'), { recursive: true })
    await fs.writeFile(
      path.join(projectPath, '.openwaggle', 'settings.json'),
      JSON.stringify({
        preferences: { model: 'legacy/file', authorizationMode: 'yolo' },
        defaultModel: 'anthropic/shared',
        providers: { only: ['anthropic'] },
      }),
      'utf-8',
    )

    // The retired preferences.model is not a default (ADR 0073).
    await expect(run(projectPath)).resolves.toEqual({
      authorizationMode: 'yolo',
      personalDefaultModel: 'openai/personal',
      sharedDefaultModel: 'anthropic/shared',
      providers: { only: ['anthropic'] },
    })
  })

  it('returns null when the file carries only a legacy model', async () => {
    await writeSettingsFile({ model: 'legacy/file' })

    await expect(run(projectPath)).resolves.toBeNull()
  })

  it('returns null when neither the file nor the DB has preferences', async () => {
    await expect(run(projectPath)).resolves.toBeNull()
  })

  it('surfaces a corrupt project settings file', async () => {
    await fs.mkdir(path.join(projectPath, '.openwaggle'), { recursive: true })
    await fs.writeFile(
      path.join(projectPath, '.openwaggle', 'settings.json'),
      '{ invalid json',
      'utf-8',
    )

    await expect(run(projectPath)).rejects.toThrow()
  })
})
