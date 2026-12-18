import { safeDecodeUnknown } from '@shared/schema'
import { projectPreferencesUpdateSchema } from '@shared/schemas/validation'
import { isAgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { ProjectPreferencesPayload } from '@shared/types/openwaggle-api-project'
import * as Effect from 'effect/Effect'
import { parseProjectDefaultModel } from '../config/project-config-parsing'
import {
  type ProjectPreferencesUpdate,
  loadProjectConfigStrict,
  setProjectDefaultModel,
  setProjectPreferences,
} from '../config/project-config'
import { SettingsService, type SettingsServiceShape } from '../services/settings-service'
import { resolveReferenceIdentity } from './project-model-removal-operation'
import { validateProjectPath } from '../utils/project-path-validation'
import { resolveEffectiveAuthorizationMode } from './agent-authorization-mode'
import { grantPendingAuthorizationsWhereFullAccess } from './agent-loop-authorization-grants'
import { platformPath } from '../platform/platform-services'

/** A default to write: `null` clears it, an invalid reference fails the write. */
function validDefaultModel(value: string | null | undefined, label: string) {
  if (value === undefined || value === null) return Effect.succeed(value)
  const model = parseProjectDefaultModel(value)
  return model === undefined
    ? Effect.fail(new Error(`${label} must be a provider/model reference.`))
    : Effect.succeed(model)
}

function validateProjectPreferences(preferences: unknown) {
  return Effect.gen(function* () {
    const result = safeDecodeUnknown(projectPreferencesUpdateSchema, preferences)
    if (!result.success) {
      return yield* Effect.fail(
        new Error(`Invalid project preferences: ${result.issues.join('; ')}`),
      )
    }
    const { authorizationMode } = result.data
    if (
      authorizationMode !== undefined &&
      authorizationMode !== null &&
      !isAgentAuthorizationMode(authorizationMode)
    ) {
      return yield* Effect.fail(new Error('Project preference authorization mode is invalid.'))
    }
    const filePreferences: ProjectPreferencesUpdate =
      authorizationMode === undefined ? {} : { authorizationMode }
    return {
      personalDefaultModel: yield* validDefaultModel(
        result.data.personalDefaultModel,
        'A personal default model',
      ),
      sharedDefaultModel: yield* validDefaultModel(
        result.data.sharedDefaultModel,
        'A shared default model',
      ),
      filePreferences,
    }
  })
}

/**
 * Reads one project's overrides as the wire payload: the file's preferences and provider scope,
 * the shared default from its `defaultModel`, and this person's default from the app's settings
 * store, keyed by the project's canonical path (ADR 0074).
 */
export function getProjectPreferencesOperation(rawProjectPath: unknown) {
  return Effect.gen(function* () {
    const requestedPath = typeof rawProjectPath === 'string' ? rawProjectPath.trim() : null
    const projectPath = yield* validateProjectPath(requestedPath)
    if (!projectPath) return null
    const settings = yield* SettingsService
    if (requestedPath && requestedPath !== projectPath && settings.recordProjectPathAlias) {
      yield* settings.recordProjectPathAlias(requestedPath, projectPath)
    }
    const config = yield* Effect.promise(() => loadProjectConfigStrict(projectPath))
    const personalDefaultModel = (yield* settings.get()).selectedModelsByProject[projectPath]
    const payload: ProjectPreferencesPayload = {
      ...config.preferences,
      ...(personalDefaultModel ? { personalDefaultModel } : {}),
      ...(config.defaultModel === undefined ? {} : { sharedDefaultModel: config.defaultModel }),
      ...(config.defaultModelInvalid ? { sharedDefaultModelInvalid: true } : {}),
      ...(config.providers ? { providers: config.providers } : {}),
    }
    return Object.keys(payload).length > 0 ? payload : null
  })
}

/**
 * Persists one project preference write.
 *
 * A personal default model lands in the app's settings store, keyed by the canonical project path;
 * it is this person's alone. A shared default model is the top-level `defaultModel` of the
 * project folder's settings file, the same file its `providers` scope is read from, so Settings and
 * Session start read what was written; the person commits it. The authorization mode stays
 * repo-local. The thinking level is never a project preference: it is Session state, and new
 * Sessions start from Pi's global default. Clearing only the personal default touches no project
 * file, so it skips the folder check: a folder deleted since it was added can still drop its row.
 */
export function setProjectPreferencesOperation(rawProjectPath: unknown, rawPreferences: unknown) {
  const path = platformPath()
  return Effect.gen(function* () {
    const requestedPath = typeof rawProjectPath === 'string' ? rawProjectPath.trim() : null
    const { personalDefaultModel, sharedDefaultModel, filePreferences } =
      yield* validateProjectPreferences(rawPreferences)
    const settings = yield* SettingsService
    const personalClearOnly =
      personalDefaultModel === null &&
      sharedDefaultModel === undefined &&
      filePreferences.authorizationMode === undefined
    if (personalClearOnly && requestedPath && path.isAbsolute(requestedPath)) {
      // Touches no project file, so a folder deleted since it was added can still drop its row.
      const projectKey = yield* resolveReferenceIdentity(settings, requestedPath)
      yield* writePersonalDefaultModel(settings, projectKey, null)
      return projectKey
    }
    const projectPath = yield* validateProjectPath(requestedPath)
    if (!projectPath) return yield* Effect.fail(new Error('Project path is required.'))
    if (requestedPath && requestedPath !== projectPath && settings.recordProjectPathAlias) {
      yield* settings.recordProjectPathAlias(requestedPath, projectPath)
    }
    // The file write goes first: it is the one that can fail (a malformed file), and a failure
    // must not leave a personal change applied behind the error Settings reports.
    if (sharedDefaultModel !== undefined) {
      yield* Effect.tryPromise({
        try: () => setProjectDefaultModel(projectPath, sharedDefaultModel),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      })
    }
    if (personalDefaultModel !== undefined) {
      yield* writePersonalDefaultModel(settings, projectPath, personalDefaultModel)
    }
    if (filePreferences.authorizationMode !== undefined) {
      yield* Effect.promise(() => setProjectPreferences(projectPath, filePreferences))
      yield* Effect.promise(() =>
        grantPendingAuthorizationsWhereFullAccess(resolveEffectiveAuthorizationMode),
      )
    }

    // Renderer mirrors (e.g. the per-project model map) must key by the canonical path this write
    // was stored under, not the caller-spelled alias, or later full-map writes would clobber it.
    return projectPath
  })
}

function writePersonalDefaultModel(
  settings: SettingsServiceShape,
  projectPath: string,
  model: string | null,
) {
  if (model !== null && settings.setProjectModel) {
    // Dedicated writer: read-modify-write happens inside the settings write queue, so
    // concurrent project preference writes cannot lose each other's map entries.
    return settings.setProjectModel(projectPath, model)
  }
  if (model === null && settings.removeProjectModel) return settings.removeProjectModel(projectPath)
  return Effect.gen(function* () {
    const { [projectPath]: _previous, ...rest } = (yield* settings.get()).selectedModelsByProject
    yield* settings.update({
      selectedModelsByProject: model === null ? rest : { ...rest, [projectPath]: model },
    })
  })
}
