/**
 * Pi configuration the Session Host reads and writes on its own disk (ADR 0079): Waggle presets
 * and the Session-tree preferences in Pi's `settings.json`, global and per project. The desktop
 * window relays these channels; it no longer opens the files itself.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import { wagglePresetDomainSchema } from '@shared/schemas/waggle'
import { wagglePresetIdSchema } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { SessionTreePreferencesService } from '../ports/session-tree-preferences-service'
import { WagglePresetsRepository } from '../ports/waggle-presets-repository'
import { validateProjectPath } from '../utils/project-path-validation'
import { optionalProjectPathArgumentSchema, withArgumentRefusal } from './host-ui-argument-schemas'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

const presetArgumentSchema = withArgumentRefusal(
  wagglePresetDomainSchema,
  'Invalid Waggle preset. Select a model for each agent or use $inherit.',
)
const presetIdArgumentSchema = withArgumentRefusal(
  wagglePresetIdSchema,
  'Waggle preset id must be a string.',
)

function presetProjectPath(rawProjectPath: unknown) {
  return decodeSessionOperationArgument(optionalProjectPathArgumentSchema, rawProjectPath)
}

export function listWagglePresetsOperation(rawProjectPath?: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* presetProjectPath(rawProjectPath)
    const repository = yield* WagglePresetsRepository
    return [...(yield* repository.list(projectPath))]
  })
}

export function saveWagglePresetOperation(rawPreset: unknown, rawProjectPath?: unknown) {
  return Effect.gen(function* () {
    const preset = yield* decodeSessionOperationArgument(presetArgumentSchema, rawPreset)
    const projectPath = yield* presetProjectPath(rawProjectPath)
    const repository = yield* WagglePresetsRepository
    return yield* Effect.uninterruptible(repository.save(preset, projectPath))
  })
}

export function deleteWagglePresetOperation(rawId: unknown, rawProjectPath?: unknown) {
  return Effect.gen(function* () {
    const id = yield* decodeSessionOperationArgument(presetIdArgumentSchema, rawId)
    const projectPath = yield* presetProjectPath(rawProjectPath)
    const repository = yield* WagglePresetsRepository
    yield* Effect.uninterruptible(repository.delete(id, projectPath))
  })
}

function validateTreeFilterMode(value: unknown) {
  if (isMatching(P.union('default', 'no-tools', 'user-only', 'labeled-only', 'all'), value)) {
    return Effect.succeed(value)
  }
  return Effect.fail(new Error('Invalid tree filter mode'))
}

/** A project path is optional here; a given one must be an existing absolute directory. */
function treePreferencesProjectPath(rawProjectPath: unknown) {
  return Effect.flatMap(presetProjectPath(rawProjectPath), validateProjectPath)
}

export function getTreeFilterModeOperation(rawProjectPath?: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* treePreferencesProjectPath(rawProjectPath)
    const preferences = yield* SessionTreePreferencesService
    return yield* preferences.getTreeFilterMode(projectPath)
  })
}

export function setTreeFilterModeOperation(rawMode: unknown, rawProjectPath?: unknown) {
  return Effect.gen(function* () {
    const mode = yield* validateTreeFilterMode(rawMode)
    const projectPath = yield* treePreferencesProjectPath(rawProjectPath)
    const preferences = yield* SessionTreePreferencesService
    yield* Effect.uninterruptible(preferences.setTreeFilterMode(mode, projectPath))
  })
}

export function getBranchSummarySkipPromptOperation(rawProjectPath?: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* treePreferencesProjectPath(rawProjectPath)
    const preferences = yield* SessionTreePreferencesService
    return yield* preferences.getBranchSummarySkipPrompt(projectPath)
  })
}
