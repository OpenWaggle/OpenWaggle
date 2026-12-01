import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../utils/project-path-validation', async () => {
  const EffectModule = await import('effect/Effect')
  return {
    validateProjectPath: (projectPath: string | null) => EffectModule.succeed(projectPath),
    validateRequiredProjectPath: (projectPath: string | null) =>
      EffectModule.succeed(projectPath ?? ''),
  }
})

vi.mock('../agent-loop-authorization-grants', () => ({
  grantPendingAuthorizationsWhereFullAccess: vi.fn(),
}))

vi.mock('../agent-authorization-mode', () => ({
  resolveEffectiveAuthorizationMode: vi.fn(),
}))

import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { SettingsService } from '../../services/settings-service'
import { removeProjectModelOperation } from '../project-model-removal-operation'

describe('removeProjectModelOperation', () => {
  let removals: string[] | undefined
  let modelWrites: [string, string][] | undefined

  beforeEach(() => {
    removals = []
    modelWrites = []
  })

  const run = (rawProjectPath: unknown, serviceOverrides: Record<string, unknown> = {}) =>
    Effect.runPromise(
      removeProjectModelOperation(rawProjectPath).pipe(
        Effect.provideService(SettingsService, {
          get: () => Effect.succeed(DEFAULT_SETTINGS),
          update: () => Effect.succeed(undefined),
          setProjectModel: (projectPath: string, model: string) =>
            Effect.sync(() => {
              modelWrites?.push([projectPath, model])
            }),
          removeProjectModel: (projectPath: string) =>
            Effect.sync(() => {
              removals?.push(projectPath)
            }),
          initialize: () => Effect.succeed(undefined),
          flushForTests: () => Effect.succeed(undefined),
          ...serviceOverrides,
        }),
      ),
    )

  const tempProjectPath = async (prefix: string) =>
    fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)))

  it('deletes the personal default and leaves the project file alone', async () => {
    const projectPath = await tempProjectPath('openwaggle-project-model-')
    await fs.mkdir(path.join(projectPath, '.openwaggle'), { recursive: true })
    const settingsFile = path.join(projectPath, '.openwaggle', 'settings.json')
    const contents = JSON.stringify({ defaultModel: 'anthropic/shared' })
    await fs.writeFile(settingsFile, contents, 'utf-8')

    await run(projectPath)

    expect(removals).toEqual([projectPath])
    expect(modelWrites).toEqual([])
    // The shared default belongs to the repository, not to this person's project list.
    expect(await fs.readFile(settingsFile, 'utf-8')).toBe(contents)
    await fs.rm(projectPath, { recursive: true, force: true })
  })

  it('removes the entry when the project directory no longer exists', async () => {
    const gonePath = await tempProjectPath('openwaggle-legacy-model-')
    await fs.rm(gonePath, { recursive: true, force: true })

    await run(gonePath)

    expect(removals).toEqual([gonePath])
  })

  it('falls back to direct map updates without the queue-safe writers', async () => {
    const gonePath = await tempProjectPath('openwaggle-legacy-model-')
    await fs.rm(gonePath, { recursive: true, force: true })
    const updates: Record<string, unknown>[] = []

    await run(gonePath, {
      setProjectModel: undefined,
      removeProjectModel: undefined,
      update: (patch: Record<string, unknown>) =>
        Effect.sync(() => {
          updates.push(patch)
        }),
    })

    expect(updates).toEqual([{ selectedModelsByProject: {} }])
    expect(modelWrites).toEqual([])
    expect(removals).toEqual([])
  })

  it('rejects relative paths without touching stored settings', async () => {
    await expect(run('relative/path')).rejects.toThrow('Project path is required.')
    expect(removals).toEqual([])
  })
})
