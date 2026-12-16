import { matchBy } from '@diegogbrisa/ts-match'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import type { AgentsResolutionResult, AgentsScopeItem } from '@shared/types/standards'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { runPlatformEffect } from '../platform/platform-services'
import { isPathInside } from '../utils/paths'

function isNotFound(error: PlatformError) {
  return error.reason._tag === 'NotFound'
}

/** `effect` with a missing path read as `fallback`; any other failure stays a failure. */
function orWhenNotFound<A, B, R>(
  effect: Effect.Effect<A, PlatformError, R>,
  fallback: Effect.Effect<B, PlatformError, R>,
) {
  return effect.pipe(Effect.catch((error) => (isNotFound(error) ? fallback : Effect.fail(error))))
}

export function resolveRootAgents(projectPath: string) {
  return runPlatformEffect(readAgentsScope(projectPath, projectPath))
}

export function resolveAgentsChainForPath(projectPath: string, targetPath: string) {
  return runPlatformEffect(agentsChainForPath(projectPath, targetPath))
}

/** The project's root AGENTS.md as a resolution with no directory scopes, for Settings > Skills. */
export function resolveProjectRootAgents(projectPath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const root = yield* readAgentsScope(projectPath, projectPath)
      const warnings = matchBy(root, 'status')
        .with('error', (value) =>
          value.error ? [`Failed to load root AGENTS.md: ${value.error}`] : [],
        )
        .with('found', 'missing', () => [])
        .exhaustive()
      const result: AgentsResolutionResult = { projectPath, root, scoped: [], warnings }
      return result
    }),
  )
}

function agentsChainForPath(projectPath: string, targetPath: string) {
  return Effect.gen(function* () {
    const root = yield* readAgentsScope(projectPath, projectPath)
    const warnings: string[] = []
    matchBy(root, 'status')
      .with('error', (value) => {
        if (value.error) {
          warnings.push(`Failed to load root AGENTS.md: ${value.error}`)
        }
      })
      .with('found', 'missing', () => undefined)
      .exhaustive()

    const targetDir = yield* resolveTargetDirectoryWithinProject(projectPath, targetPath)
    const dirs = yield* listScopeDirectories(projectPath, targetDir)
    const scoped: AgentsScopeItem[] = []

    // Scope reads are independent; fetch concurrently then fold in directory order.
    const scopes = yield* Effect.forEach(
      dirs.slice(1),
      (dir) => readAgentsScope(projectPath, dir),
      { concurrency: 'unbounded' },
    )
    for (const scope of scopes) {
      matchBy(scope, 'status')
        .with('found', (value) => {
          scoped.push(value)
        })
        .with('error', (value) => {
          if (value.error) {
            warnings.push(
              `Failed to load AGENTS.md for scope "${value.scopeRelativeDir}": ${value.error}`,
            )
          }
        })
        .with('missing', () => undefined)
        .exhaustive()
    }

    return { projectPath, root, scoped, warnings }
  })
}

function resolveTargetDirectoryWithinProject(projectPath: string, targetPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const projectRoot = path.resolve(projectPath)
    // Real paths in the letter case the volume stores, so a target typed in another case is
    // compared as the folder it names.
    const projectRootReal = yield* orWhenNotFound(
      realPathAsStored(projectRoot),
      Effect.succeed(projectRoot),
    )
    const typedPath = path.isAbsolute(targetPath)
      ? path.resolve(targetPath)
      : path.resolve(projectRoot, targetPath)

    const candidateForBoundary = yield* resolveCandidatePathForBoundary(typedPath)
    if (!isPathInside(projectRootReal, candidateForBoundary)) {
      return yield* Effect.fail(new Error('Target path resolves outside the project directory'))
    }
    // A target inside only by its real path (another letter case, a link from outside) is named
    // below the project as the project path spells it, so its scopes never climb out of it.
    const candidateAbsolutePath = isPathInside(projectRoot, typedPath)
      ? typedPath
      : path.join(projectRoot, path.relative(projectRootReal, candidateForBoundary))

    return yield* orWhenNotFound(
      fs
        .stat(candidateAbsolutePath)
        .pipe(
          Effect.map((stat) =>
            stat.type === 'Directory' ? candidateAbsolutePath : path.dirname(candidateAbsolutePath),
          ),
        ),
      Effect.succeed(path.dirname(candidateAbsolutePath)),
    )
  })
}

/** The real path of `targetPath`, or of its nearest existing parent when it does not exist. */
function resolveCandidatePathForBoundary(targetPath: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const realOrNull = (candidate: string) =>
      orWhenNotFound(realPathAsStored(candidate), Effect.succeed(null))
    const direct = yield* realOrNull(targetPath)
    if (direct !== null) return direct

    let parent = path.dirname(targetPath)
    while (parent !== path.dirname(parent)) {
      const real = yield* realOrNull(parent)
      if (real !== null) return real
      parent = path.dirname(parent)
    }
    return path.resolve(targetPath)
  })
}

function listScopeDirectories(projectPath: string, targetDir: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const root = path.resolve(projectPath)
    const relative = path.relative(root, path.resolve(targetDir))
    if (!relative || relative === '.') {
      return [root]
    }

    const segments = relative.split(path.sep).filter((segment) => segment.length > 0)
    const dirs = [root]
    let current = root
    for (const segment of segments) {
      current = path.join(current, segment)
      dirs.push(current)
    }

    return dirs
  })
}

function readAgentsScope(projectPath: string, scopeDir: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const filePath = path.join(scopeDir, 'AGENTS.md')
    const relative = path.relative(path.resolve(projectPath), path.resolve(scopeDir))
    const scopeRelativeDir = relative.length === 0 ? '.' : relative
    const scope = { filePath, scopeDir, scopeRelativeDir }

    return yield* fs.readFileString(filePath, 'utf8').pipe(
      Effect.map((content) => {
        const item: AgentsScopeItem = { ...scope, content, status: 'found' }
        return item
      }),
      Effect.catch((error) =>
        Effect.succeed<AgentsScopeItem>(
          isNotFound(error)
            ? { ...scope, content: '', status: 'missing' }
            : { ...scope, content: '', status: 'error', error: error.message },
        ),
      ),
    )
  })
}
