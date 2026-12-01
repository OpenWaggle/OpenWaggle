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
    // A folder deleted since it was added fails validation, as the real check's realpath does.
    validateProjectPath: (projectPath: string | null) =>
      projectPath?.startsWith('/gone/')
        ? EffectModule.fail(new Error(`ENOENT: no such file or directory '${projectPath}'`))
        : EffectModule.succeed(projectPath),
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

/** Writes the project's `.openwaggle/settings.json`: an object as JSON, a string as it is. */
async function writeProjectSettings(projectPath: string, contents: unknown) {
  const settingsFile = path.join(projectPath, '.openwaggle', 'settings.json')
  await fs.mkdir(path.dirname(settingsFile), { recursive: true })
  const text = typeof contents === 'string' ? contents : JSON.stringify(contents)
  await fs.writeFile(settingsFile, text, 'utf-8')
  return settingsFile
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

  it('clears the personal default of a folder that no longer exists', async () => {
    storedModels = { '/gone/repo': 'openai/gpt-4.1', '/other': 'other/provider' }

    await expect(
      run(setProjectPreferencesOperation('/gone/repo', { personalDefaultModel: null })),
    ).resolves.toBe('/gone/repo')

    expect(updates).toEqual([{ selectedModelsByProject: { '/other': 'other/provider' } }])
  })

  it('still refuses a write to the shared file of a folder that no longer exists', async () => {
    storedModels = { '/gone/repo': 'openai/gpt-4.1' }

    await expect(
      run(
        setProjectPreferencesOperation('/gone/repo', {
          personalDefaultModel: null,
          sharedDefaultModel: null,
        }),
      ),
    ).rejects.toThrow('ENOENT')
    expect(updates).toEqual([])
  })

  it('refuses a personal default that is not a provider/model reference', async () => {
    await expect(
      run(setProjectPreferencesOperation('/project', { personalDefaultModel: 'gpt-4.1' })),
    ).rejects.toThrow('provider/model')
    expect(updates).toEqual([])
  })

  it('writes the shared default into the project file and clears it again', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-shared-default-'))
    const settingsFile = await writeProjectSettings(projectPath, { providers: { openai: false } })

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

  it('clears a shared default that is not a provider/model reference', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-invalid-default-'))
    const settingsFile = await writeProjectSettings(projectPath, {
      defaultModel: 42,
      providers: {},
    })

    await run(setProjectPreferencesOperation(projectPath, { sharedDefaultModel: null }))

    expect(JSON.parse(await fs.readFile(settingsFile, 'utf-8'))).toEqual({ providers: {} })
  })

  it('leaves the personal default alone when the shared write fails', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-malformed-file-'))
    await writeProjectSettings(projectPath, '{ invalid')

    await expect(
      run(
        setProjectPreferencesOperation(projectPath, {
          personalDefaultModel: 'openai/personal',
          sharedDefaultModel: 'anthropic/shared',
        }),
      ),
    ).rejects.toThrow()

    expect(updates).toEqual([])
  })

  it('neither migrates nor keeps a legacy preferences.model on an unrelated write', async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-legacy-model-'))
    await writeProjectSettings(projectPath, { preferences: { model: 'legacy/file' } })

    await run(
      setProjectPreferencesOperation(projectPath, { authorizationMode: 'ask-for-approval' }),
    )

    // ADR 0074: the upgrade is a clean slate, so the retired value never becomes a default.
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

  beforeEach(async () => {
    storedModels = {}
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-project-prefs-'))
  })

  afterEach(async () => {
    await fs.rm(projectPath, { recursive: true, force: true })
  })

  it('returns the personal and shared defaults beside the provider scope', async () => {
    storedModels = { [projectPath]: 'openai/personal' }
    await writeProjectSettings(projectPath, {
      preferences: { model: 'legacy/file', authorizationMode: 'yolo' },
      defaultModel: 'anthropic/shared',
      providers: { only: ['anthropic'] },
    })

    // The retired preferences.model is not a default (ADR 0074).
    await expect(run(projectPath)).resolves.toEqual({
      authorizationMode: 'yolo',
      personalDefaultModel: 'openai/personal',
      sharedDefaultModel: 'anthropic/shared',
      providers: { only: ['anthropic'] },
    })
  })

  it('flags a shared default that is not a provider/model reference, without returning it', async () => {
    await writeProjectSettings(projectPath, { defaultModel: 'not a model' })

    await expect(run(projectPath)).resolves.toEqual({ sharedDefaultModelInvalid: true })
  })

  it('returns null when the file carries only a legacy model', async () => {
    await writeProjectSettings(projectPath, { preferences: { model: 'legacy/file' } })

    await expect(run(projectPath)).resolves.toBeNull()
  })

  it('returns null when neither the file nor the DB has preferences', async () => {
    await expect(run(projectPath)).resolves.toBeNull()
  })

  it('surfaces a corrupt project settings file', async () => {
    await writeProjectSettings(projectPath, '{ invalid json')

    await expect(run(projectPath)).rejects.toThrow()
  })
})
