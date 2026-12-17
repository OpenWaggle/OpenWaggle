/**
 * Where Comb keeps each set of notes (#622 decisions 10, 11 and 21). Personal notes and each
 * project's notes are separate stores. By default they live in OpenWaggle's user data: Personal
 * notes in one folder, and each project in a folder of its own named after the project and keyed
 * by a hash of its path, so all worktrees of a project share it. The user can choose another
 * folder for any store in Settings > Memory; Comb reads that choice at every operation, never
 * moves notes between folders, and never creates a chosen folder that is missing: a missing drive
 * makes the store unavailable rather than starting an empty one in its place.
 */
import type { MemoryCombFolders } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import type { NoteScope } from '../../domain/memory/note'
import { MemoryProviderError } from '../../ports/memory-provider'
import { platformPath } from '../../platform/platform-services'
import { sha256 } from '../platform/hashing'

const PROJECT_KEY_HASH_LENGTH = 16
const PROJECT_KEY_NAME_LENGTH = 40

export interface CombStoreFolder {
  readonly path: string
  /** Chosen in Settings: it must already exist. A default folder is made when first written. */
  readonly chosen: boolean
}

export interface CombFolderOptions {
  /** Where Personal notes live unless the user chose a folder. */
  readonly personalFolder: string
  /** The folder that holds a default store per project. */
  readonly projectsFolder: string
  /** The folders chosen in Settings, read at each operation; none chosen when absent. */
  readonly chosenFolders?: () => Effect.Effect<MemoryCombFolders, MemoryProviderError>
}

/**
 * The name of a project's default store: its folder name for people browsing the folder, then a
 * hash of its full path so two projects with the same name never share notes.
 */
export function projectStoreName(projectPath: string) {
  const path = platformPath()
  const resolved = path.resolve(projectPath)
  const name = path
    .basename(resolved)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PROJECT_KEY_NAME_LENGTH)
  const hash = sha256(resolved, 'hex').slice(0, PROJECT_KEY_HASH_LENGTH)
  return `${name || 'project'}-${hash}`
}

function chosenFolder(folder: string, scope: NoteScope) {
  if (!platformPath().isAbsolute(folder)) {
    return Effect.fail(
      new MemoryProviderError(
        'unavailable',
        `The ${scope.kind === 'personal' ? 'Personal' : 'Project'} notes folder ${JSON.stringify(folder)} is not a full path.`,
      ),
    )
  }
  const store: CombStoreFolder = { path: folder, chosen: true }
  return Effect.succeed(store)
}

export function chosenCombFolders(options: CombFolderOptions) {
  const none: MemoryCombFolders = { personal: null, projects: {} }
  return options.chosenFolders?.() ?? Effect.succeed(none)
}

/** The folder of one scope's store. */
export function combStoreFolder(options: CombFolderOptions, scope: NoteScope) {
  return Effect.gen(function* () {
    const chosen = yield* chosenCombFolders(options)
    if (scope.kind === 'personal') {
      if (chosen.personal) return yield* chosenFolder(chosen.personal, scope)
      const store: CombStoreFolder = { path: options.personalFolder, chosen: false }
      return store
    }
    if (!scope.projectPath) {
      return yield* Effect.fail(new MemoryProviderError('invalid', 'Project notes need a project.'))
    }
    const projectFolder = chosen.projects[scope.projectPath]
    if (projectFolder) return yield* chosenFolder(projectFolder, scope)
    const store: CombStoreFolder = {
      path: platformPath().join(options.projectsFolder, projectStoreName(scope.projectPath)),
      chosen: false,
    }
    return store
  })
}
