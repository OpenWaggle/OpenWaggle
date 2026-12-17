import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import type { SkillCatalogResult, SkillDiscoveryItem } from '@shared/types/standards'
import { normalizeSkillId as normalizeSkillIdValue } from '@shared/utils/skill-id'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { fileText } from '../adapters/platform-file-access'
import { isPathInside } from '../utils/paths'
import { parseSkillDocument } from './skill-document'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { failureMessage, isPlatformFailure } from '../platform/platform-file-errors'

export type LoadedSkillDefinition = SkillDiscoveryItem

export interface LoadedSkillCatalog extends SkillCatalogResult {
  readonly skills: readonly LoadedSkillDefinition[]
}

export interface LoadedSkillInstructions extends SkillDiscoveryItem {
  readonly instructions: string
}

/**
 * Skill directories scanned in order. Both `.openwaggle/skills` and
 * `.agents/skills` are supported. When a skill ID exists in both,
 * the first directory wins (`.openwaggle` takes precedence).
 */
const SKILL_DIRS = [
  ['.openwaggle', 'skills'],
  ['.agents', 'skills'],
] as const

function resolveSkillRoots(projectPath: string) {
  const path = platformPath()
  return SKILL_DIRS.map((segments) => path.join(projectPath, ...segments))
}

function scanSkillCatalog(projectPath: string, toggles: Readonly<Record<string, boolean>>) {
  return Effect.gen(function* () {
    const seenSkillIds = new Set<string>()
    const allSkills: LoadedSkillDefinition[] = []
    const projectRoot = yield* projectRootOf(projectPath)

    for (const skillsRoot of resolveSkillRoots(projectPath)) {
      const folderEntries = yield* readDirectoryEntries(skillsRoot)
      if (folderEntries === null) continue

      const rootSkills = yield* Effect.forEach(
        folderEntries.filter((entry) => entry.type === 'Directory'),
        (entry) => loadSkillMetadata(projectRoot, skillsRoot, entry.name, toggles),
        { concurrency: 'unbounded' },
      )

      for (const skill of rootSkills) {
        if (!seenSkillIds.has(skill.id)) {
          seenSkillIds.add(skill.id)
          allSkills.push(skill)
        }
      }
    }

    allSkills.sort((a, b) => a.id.localeCompare(b.id))

    return {
      projectPath,
      skills: allSkills,
    }
  })
}

export function loadSkillCatalog(
  projectPath: string,
  toggles: Readonly<Record<string, boolean>> = {},
) {
  return runPlatformEffect(scanSkillCatalog(projectPath, toggles))
}

export function toSkillCatalogResult(catalog: LoadedSkillCatalog) {
  return catalog
}

function findSkillInstructions(
  projectPath: string,
  canonicalSkillId: string,
  toggles: Readonly<Record<string, boolean>>,
) {
  return Effect.gen(function* () {
    const path = platformPath()
    const projectRoot = yield* projectRootOf(projectPath)

    // Search all skill roots for the requested skill
    for (const skillsRoot of resolveSkillRoots(projectPath)) {
      const folderEntries = yield* readDirectoryEntries(skillsRoot)
      if (folderEntries === null) continue

      const matchingFolders = folderEntries.flatMap((entry) =>
        entry.type === 'Directory' && normalizeSkillId(entry.name) === canonicalSkillId
          ? [entry.name]
          : [],
      )

      if (matchingFolders.length === 0) continue

      if (matchingFolders.length > 1) {
        return yield* Effect.fail(
          new Error(
            `Skill "${canonicalSkillId}" is ambiguous (${matchingFolders.join(', ')}). Use a unique folder id.`,
          ),
        )
      }

      const folderName = matchingFolders[0]
      if (!folderName) continue

      const folderPath = path.join(skillsRoot, folderName)
      const skillPath = path.join(folderPath, 'SKILL.md')
      const enabled = toggles[canonicalSkillId] ?? true
      const hasScripts = yield* hasScriptsFolder(folderPath)

      return yield* readSkillFileWithinProject(projectRoot, skillPath).pipe(
        Effect.flatMap(parsedSkillDocument),
        Effect.map(
          (parsed) =>
            ({
              id: canonicalSkillId,
              name: parsed.name,
              description: parsed.description,
              folderPath,
              skillPath,
              hasScripts,
              enabled,
              loadStatus: 'ok',
              instructions: parsed.body,
            }) satisfies LoadedSkillInstructions,
        ),
        Effect.mapError(
          (error) => new Error(formatSkillError(projectPath, folderName, error), { cause: error }),
        ),
      )
    }

    return yield* Effect.fail(new Error(`Skill "${canonicalSkillId}" was not found.`))
  })
}

export async function loadSkillInstructions(
  projectPath: string,
  skillId: string,
  toggles: Readonly<Record<string, boolean>> = {},
) {
  const canonicalSkillId = normalizeRequestedSkillId(skillId)
  return runPlatformEffect(findSkillInstructions(projectPath, canonicalSkillId, toggles))
}

function createDefaultSkillDefinition(
  skillId: string,
  folderPath: string,
  skillPath: string,
  enabled: boolean,
) {
  return {
    id: skillId,
    name: skillId,
    description: '',
    folderPath,
    skillPath,
    hasScripts: false,
    enabled,
    loadStatus: 'error',
  } satisfies SkillDiscoveryItem
}

function loadSkillMetadata(
  projectRoot: ProjectRoot,
  skillsRoot: string,
  folderName: string,
  toggles: Readonly<Record<string, boolean>>,
) {
  return Effect.gen(function* () {
    const path = platformPath()
    const folderPath = path.join(skillsRoot, folderName)
    const skillPath = path.join(folderPath, 'SKILL.md')
    const skillId = normalizeSkillId(folderName)
    const enabled = toggles[skillId] ?? true
    const hasScripts = yield* hasScriptsFolder(folderPath)
    const base = createDefaultSkillDefinition(skillId, folderPath, skillPath, enabled)

    return yield* readSkillFileWithinProject(projectRoot, skillPath).pipe(
      Effect.flatMap(parsedSkillDocument),
      Effect.map((parsed) => {
        const definition: LoadedSkillDefinition = {
          ...base,
          name: parsed.name,
          description: parsed.description,
          hasScripts,
          loadStatus: 'ok',
        }
        return definition
      }),
      Effect.catch((error) => {
        const definition: LoadedSkillDefinition = {
          ...base,
          hasScripts,
          loadError: formatSkillError(projectRoot.path, folderName, error),
        }
        return Effect.succeed(definition)
      }),
    )
  })
}

/** The project folder, and its real path, resolved once per scan however many skills ask. */
interface ProjectRoot {
  readonly path: string
  readonly realPath: Effect.Effect<string, PlatformError, FileSystem.FileSystem | Path.Path>
}

function projectRootOf(projectPath: string) {
  return Effect.map(
    Effect.cached(resolveRealPath(projectPath)),
    (realPath) => ({ path: projectPath, realPath }) satisfies ProjectRoot,
  )
}

function readSkillFileWithinProject(projectRoot: ProjectRoot, skillPath: string) {
  return Effect.gen(function* () {
    // Independent path resolutions — run them concurrently.
    const [projectRootReal, skillRealPath] = yield* Effect.all(
      [projectRoot.realPath, resolveRealPath(skillPath)],
      { concurrency: 'unbounded' },
    )

    if (!isPathInside(projectRootReal, skillRealPath)) {
      return yield* Effect.fail(
        new Error('SKILL.md resolves outside the project directory (symlink)'),
      )
    }

    return yield* fileText(skillRealPath)
  })
}

function resolveRealPath(targetPath: string) {
  // Compared for containment, so in the letter case the file system stores.
  return realPathAsStored(targetPath).pipe(
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.sync(() => platformPath().resolve(targetPath)),
    ),
  )
}

/** The skill document, or the error its parser threw. */
function parsedSkillDocument(raw: string) {
  return Effect.try({ try: () => parseSkillDocument(raw), catch: (error) => error })
}

function formatSkillError(_projectPath: string, folderName: string, error: unknown) {
  return `${folderName}/SKILL.md: ${failureMessage(error)}`
}

function hasScriptsFolder(folderPath: string) {
  const scriptsPath = platformPath().join(folderPath, 'scripts')
  return FileSystem.FileSystem.use((fs) => fs.stat(scriptsPath)).pipe(
    Effect.map((stat) => stat.type === 'Directory'),
    Effect.orElseSucceed(() => false),
  )
}

export function normalizeRequestedSkillId(skillId: string) {
  const canonicalSkillId = skillId.trim().toLowerCase()
  if (!canonicalSkillId) {
    throw new Error('skillId is required')
  }

  if (normalizeSkillId(canonicalSkillId) !== canonicalSkillId) {
    throw new Error(`Invalid skill id "${skillId}". Use lowercase letters, numbers, '-' or '_'.`)
  }

  return canonicalSkillId
}

export function normalizeSkillId(folderName: string) {
  return normalizeSkillIdValue(folderName)
}

function readDirectoryEntries(dirPath: string) {
  return FileSystem.FileSystem.use((fs) => fs.readDirectoryEntries(dirPath)).pipe(
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.succeed(null),
    ),
  )
}
