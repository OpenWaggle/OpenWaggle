import * as Effect from 'effect/Effect'
import { SettingsService, type SettingsServiceShape } from '../services/settings-service'
import { PlatformServicesLive, platformPath } from '../platform/platform-services'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'

/**
 * Removes one project's personal default model. The project directory may already be gone — moved
 * or deleted outside OpenWaggle — so the recorded alias identity is authoritative and realpath is
 * only a fallback; canonicalization never mutates an unrelated project.
 */
function clearProjectModelEntry(settings: SettingsServiceShape, projectPath: string) {
  if (settings.removeProjectModel) return settings.removeProjectModel(projectPath)
  return Effect.gen(function* () {
    const { [projectPath]: _removed, ...rest } = (yield* settings.get()).selectedModelsByProject
    yield* settings.update({ selectedModelsByProject: rest })
  })
}

/**
 * Puts one identity's personal default back to what it was before a removal started: the prior
 * entry when there was one, otherwise no entry at all.
 */
function restoreProjectModelEntry(
  settings: SettingsServiceShape,
  canonicalPath: string,
  priorEntry: string | undefined,
) {
  if (priorEntry === undefined) return clearProjectModelEntry(settings, canonicalPath)
  if (settings.setProjectModel) return settings.setProjectModel(canonicalPath, priorEntry)
  const effect: Effect.Effect<void, Error> = Effect.gen(function* () {
    const current = yield* settings.get()
    yield* settings.update({
      selectedModelsByProject: { ...current.selectedModelsByProject, [canonicalPath]: priorEntry },
    })
  })
  return effect
}

/** `target` through any symlink, or as given when it cannot be resolved. */
function realPathOrAsGiven(target: string) {
  return realPathAsStored(target).pipe(
    Effect.orElseSucceed(() => target),
    Effect.provide(PlatformServicesLive),
  )
}

/**
 * Resolves one project reference to its stored identity: the recorded alias mapping when present,
 * otherwise the realpath of the directory (or the raw path when the directory is gone).
 */
export function resolveReferenceIdentity(settings: SettingsServiceShape, referencePath: string) {
  return Effect.gen(function* () {
    if (settings.resolveProjectPathAlias) {
      const recorded = yield* settings.resolveProjectPathAlias(referencePath)
      if (recorded !== undefined) return recorded
    }
    return yield* realPathOrAsGiven(referencePath)
  })
}

/**
 * Deletes alias records pointing at a fully removed canonical: alias recording is
 * insert-if-absent, so stale entries would pin the dead identity forever. The removed reference's
 * own record is already gone by the time this runs.
 */
function removeStaleAliasRecords(
  settings: SettingsServiceShape,
  canonicalPath: string,
  removedPath: string,
) {
  return Effect.gen(function* () {
    const current = yield* settings.get()
    const aliases = { ...current.projectPathAliases }
    let stale = false
    for (const [alias, target] of Object.entries(aliases)) {
      if (target === canonicalPath && alias !== removedPath) {
        delete aliases[alias]
        stale = true
      }
    }
    if (stale) yield* settings.update({ projectPathAliases: aliases })
  })
}

export function removeProjectModelOperation(rawProjectPath: unknown, rawRemainingPaths?: unknown) {
  const path = platformPath()
  return Effect.gen(function* () {
    const projectPath = typeof rawProjectPath === 'string' ? rawProjectPath.trim() : ''
    if (!projectPath || !path.isAbsolute(projectPath)) {
      return yield* Effect.fail(new Error('Project path is required.'))
    }
    const settings = yield* SettingsService
    // The recorded alias identity is authoritative for a saved reference: it is the canonical key
    // the project's reads and writes actually used. realpath is only consulted when nothing was
    // recorded, so a retargeted symlink can never make removal mutate an unrelated project, and a
    // deleted directory still resolves through the map instead of the raw alias.
    const recordedCanonical = settings.resolveProjectPathAlias
      ? yield* settings.resolveProjectPathAlias(projectPath)
      : undefined
    const canonicalPath = recordedCanonical ?? (yield* realPathOrAsGiven(projectPath))
    // While another surviving project reference resolves to the same identity — an upgraded
    // profile can list both the alias and its canonical path — the model must stay for it.
    const remainingPaths = Array.isArray(rawRemainingPaths)
      ? rawRemainingPaths.filter(
          (candidate): candidate is string => typeof candidate === 'string' && !!candidate,
        )
      : []
    for (const remaining of remainingPaths) {
      if (remaining === projectPath) continue
      const remainingIdentity = yield* resolveReferenceIdentity(settings, remaining)
      if (remainingIdentity === canonicalPath) {
        // A surviving reference shares this identity: keep the model for it and drop only the
        // removed reference's alias record.
        if (settings.removeProjectPathAlias) {
          yield* settings.removeProjectPathAlias(projectPath)
        }
        return canonicalPath
      }
    }
    const current = yield* settings.get()
    const priorEntry = Object.hasOwn(current.selectedModelsByProject, canonicalPath)
      ? current.selectedModelsByProject[canonicalPath]
      : undefined
    yield* Effect.gen(function* () {
      yield* clearProjectModelEntry(settings, canonicalPath)
      if (settings.removeProjectPathAlias) {
        yield* settings.removeProjectPathAlias(projectPath)
      }
      // No surviving reference resolves to this identity (the loop above returned otherwise), so
      // every alias record still targeting the removed canonical is stale.
      yield* removeStaleAliasRecords(settings, canonicalPath, projectPath)
    }).pipe(
      // These are separately persisted steps, so a later one can fail after the model is gone.
      // The caller keeps the project visible on failure, so its model and alias record are put
      // back under the same recorded identity the deletion used before the error propagates.
      Effect.tapError(() =>
        Effect.gen(function* () {
          yield* restoreProjectModelEntry(settings, canonicalPath, priorEntry)
          if (recordedCanonical !== undefined && settings.recordProjectPathAlias) {
            yield* settings.recordProjectPathAlias(projectPath, recordedCanonical)
          }
        }).pipe(Effect.catch(() => Effect.void)),
      ),
    )
    return canonicalPath
  })
}
