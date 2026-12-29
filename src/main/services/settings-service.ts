import type { Settings } from '@shared/types/settings'
import { Context, Effect, Layer } from 'effect'
import { SettingsStoreReadError } from '../errors'
import { isAppDatabaseClientIsolated } from './database-access-mode'
import { setActiveConfiguredWorktreesRoot } from './git/session-worktree-path'

export interface SettingsServiceShape {
  readonly get: () => Effect.Effect<Settings, SettingsStoreReadError>
  readonly update: (partial: Partial<Settings>) => Effect.Effect<void, Error>
  readonly setSkillEnabled?: (
    projectPath: string,
    skillId: string,
    enabled: boolean,
  ) => Effect.Effect<void, Error>
  readonly setAgentDefinitionEnabled?: (
    projectPath: string,
    agentName: string,
    enabled: boolean,
  ) => Effect.Effect<void, Error>
  /** Writes one project's personal default model to the app DB (ADR 0074). Never touches the repo-local project settings file. */
  readonly setProjectModel?: (projectPath: string, model: string) => Effect.Effect<void, Error>
  /** Deletes a project's personal default model entry. */
  readonly removeProjectModel?: (projectPath: string) => Effect.Effect<void, Error>
  /** Records an aliased project path's canonical identity so removals can resolve it later. */
  readonly recordProjectPathAlias?: (
    alias: string,
    canonicalPath: string,
  ) => Effect.Effect<void, Error>
  /** Resolves an aliased project path through the recorded alias map. */
  readonly resolveProjectPathAlias?: (alias: string) => Effect.Effect<string | undefined, Error>
  /** Drops one aliased project path's recorded identity after its references are removed. */
  readonly removeProjectPathAlias?: (alias: string) => Effect.Effect<void, Error>
  readonly initialize: () => Effect.Effect<void, SettingsStoreReadError>
  readonly flushForTests: () => Effect.Effect<void, Error>
}

/**
 * Alias-map effects read through the same cache-refresh gate as the rest of the service; kept
 * separate so the Live constructor stays within function-size limits.
 */
async function createProjectAliasEffects(readSettings: () => Promise<unknown>) {
  const { lookupProjectPathAlias, recordProjectPathAliasDurably, deleteProjectPathAliasDurably } =
    await import('../store/settings/project-path-alias-writers')
  return {
    recordProjectPathAlias: (alias: string, canonicalPath: string) =>
      Effect.tryPromise({
        try: async () => {
          await readSettings()
          await recordProjectPathAliasDurably(alias, canonicalPath)
        },
        catch: toError,
      }),
    resolveProjectPathAlias: (alias: string) =>
      Effect.tryPromise({
        try: async () => {
          await readSettings()
          return await lookupProjectPathAlias(alias)
        },
        catch: toError,
      }),
    removeProjectPathAlias: (alias: string) =>
      Effect.tryPromise({
        try: async () => {
          await readSettings()
          await deleteProjectPathAliasDurably(alias)
        },
        catch: toError,
      }),
  }
}

function toSettingsReadError(cause: unknown) {
  return cause instanceof SettingsStoreReadError
    ? cause
    : new SettingsStoreReadError({
        operation: 'read',
        message: 'OpenWaggle could not read saved settings.',
        cause,
      })
}

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

export class SettingsService extends Context.Service<SettingsService, SettingsServiceShape>()(
  '@openwaggle/SettingsService',
) {
  // Dynamic import defers settings.ts module-level side effects (electron.safeStorage)
  // until runtime initialization, preventing test breakage in unrelated suites.
  static readonly Live = Effect.promise(async () => {
    const settingsStore = await import('../store/settings')
    const {
      getSettings,
      updateSettingsDurably,
      updateSkillToggleDurably,
      updateAgentDefinitionToggleDurably,
      updateSelectedModelDurably,
      deleteSelectedModelDurably,
      initializeSettingsStore,
      refreshSettingsStore,
      hydrateSettingsStoreFromHost,
      flushSettingsStoreForTests,
    } = settingsStore
    const readSettings = async () => {
      if (isAppDatabaseClientIsolated()) {
        // Native browser access must observe revocations made by any Host client.
        const { invokeConfiguredHostUi } = await import('../application/gui-session-command-router')
        const remote = await invokeConfiguredHostUi('settings:get', [])
        if (!remote.handled) throw new Error('Attached GUI lost its Session Host settings route.')
        hydrateSettingsStoreFromHost(remote.result)
      } else {
        await initializeSettingsStore()
        await refreshSettingsStore()
      }
      const current = getSettings()
      setActiveConfiguredWorktreesRoot(current.worktreesDirectory)
      return current
    }
    return Layer.succeed(SettingsService, {
      get: () => Effect.tryPromise({ try: readSettings, catch: toSettingsReadError }),
      update: (partial) =>
        Effect.tryPromise({
          try: async () => {
            await readSettings()
            await updateSettingsDurably(partial)
            setActiveConfiguredWorktreesRoot(getSettings().worktreesDirectory)
          },
          catch: toError,
        }),
      setSkillEnabled: (projectPath, skillId, enabled) =>
        Effect.tryPromise({
          try: async () => {
            await readSettings()
            await updateSkillToggleDurably(projectPath, skillId, enabled)
          },
          catch: toError,
        }),
      setAgentDefinitionEnabled: (projectPath, agentName, enabled) =>
        Effect.tryPromise({
          try: async () => {
            await readSettings()
            await updateAgentDefinitionToggleDurably(projectPath, agentName, enabled)
          },
          catch: toError,
        }),
      setProjectModel: (projectPath, model) =>
        Effect.tryPromise({
          try: async () => {
            await readSettings()
            await updateSelectedModelDurably(projectPath, model)
          },
          catch: toError,
        }),
      removeProjectModel: (projectPath) =>
        Effect.tryPromise({
          try: async () => {
            await readSettings()
            await deleteSelectedModelDurably(projectPath)
          },
          catch: toError,
        }),
      ...(await createProjectAliasEffects(readSettings)),
      initialize: () =>
        Effect.tryPromise({
          try: async () => {
            if (!isAppDatabaseClientIsolated()) await initializeSettingsStore()
            setActiveConfiguredWorktreesRoot(getSettings().worktreesDirectory)
          },
          catch: toSettingsReadError,
        }),
      flushForTests: () =>
        Effect.tryPromise({
          try: async () => {
            await flushSettingsStoreForTests()
            setActiveConfiguredWorktreesRoot(null)
          },
          catch: toError,
        }),
    } satisfies SettingsServiceShape)
  }).pipe(Layer.unwrap)
}
