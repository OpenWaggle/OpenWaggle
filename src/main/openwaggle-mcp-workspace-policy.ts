import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { isPlatformError } from 'effect/PlatformError'
import { realPathAsStored } from './adapters/filesystem/real-path-as-stored'
import { mcpLocalRefusal } from './openwaggle-mcp-refusal-message'
import { runPlatformEffect } from './platform/platform-services'

interface WorkspaceGrantScope {
  readonly workspaceRoots: readonly string[]
  readonly sessionIds: ReadonlySet<string>
}

function isWithinRoot(path: Path.Path, candidate: string, root: string) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

const isMissingPath = (error: unknown) => isPlatformError(error) && error.reason._tag === 'NotFound'

/** The real path in the letter case the file system stores, as `realpathSync.native` gave it. */
const canonicalExistingPath = Effect.fnUntraced(function* (input: string) {
  const path = yield* Path.Path
  return yield* realPathAsStored(path.resolve(input))
})

const assertCanonicalGrantRoot = Effect.fnUntraced(function* (root: string) {
  const path = yield* Path.Path
  const absolute = path.resolve(root)
  const canonical = yield* canonicalExistingPath(absolute)
  if (canonical !== absolute) {
    return yield* Effect.fail(
      mcpLocalRefusal(
        'target_scope_denied',
        `Workspace grant changed after this server started: ${JSON.stringify(root)}.`,
      ),
    )
  }
  return canonical
})

const canonicalProjectPath = Effect.fnUntraced(function* (input: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const resolved = path.resolve(input)
  const existing = yield* canonicalExistingPath(resolved).pipe(
    Effect.map((real) => ({ path: real, exists: true })),
    Effect.catchIf(isMissingPath, () => Effect.succeed(undefined)),
  )
  if (existing) return existing

  const entry = yield* fs
    .lstat(resolved)
    .pipe(Effect.catchIf(isMissingPath, () => Effect.succeed(undefined)))
  if (entry?.type === 'SymbolicLink') {
    return yield* Effect.fail(
      new Error(`Project ${JSON.stringify(resolved)} is an unresolved symbolic link.`),
    )
  }

  const parent = path.dirname(resolved)
  if (parent === resolved) {
    return yield* Effect.fail(new Error(`Project ${JSON.stringify(resolved)} was not found.`))
  }
  return {
    path: path.join(yield* canonicalExistingPath(parent), path.basename(resolved)),
    exists: false,
  }
})

const projectAllowed = Effect.fnUntraced(function* (
  options: WorkspaceGrantScope,
  projectPath: string,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const candidate = yield* canonicalProjectPath(projectPath)
  if (options.workspaceRoots.length > 0) {
    let granted = false
    for (const root of options.workspaceRoots) {
      if (isWithinRoot(path, candidate.path, yield* assertCanonicalGrantRoot(root))) {
        granted = true
        break
      }
    }
    if (!granted) {
      return yield* Effect.fail(
        mcpLocalRefusal(
          'target_scope_denied',
          `Project ${JSON.stringify(candidate.path)} is outside this server profile's workspace grants.`,
        ),
      )
    }
  }
  if (!candidate.exists) {
    return yield* Effect.fail(
      new Error(
        `Project ${JSON.stringify(candidate.path)} does not exist. Create it before starting a hosted MCP session or task.`,
      ),
    )
  }
  if ((yield* fs.stat(candidate.path)).type !== 'Directory') {
    return yield* Effect.fail(
      new Error(`Project ${JSON.stringify(candidate.path)} is not a directory.`),
    )
  }
  return candidate.path
})

/**
 * The project's canonical path once the grants allow it. A file failure rejects with Node's error,
 * as `realpathSync.native` and `statSync` threw it, so the CLI and MCP refusals read the same.
 */
export function assertProjectAllowed(options: WorkspaceGrantScope, projectPath: string) {
  return runPlatformEffect(
    projectAllowed(options, projectPath).pipe(
      Effect.mapError((error) =>
        isPlatformError(error) && error.cause instanceof Error ? error.cause : error,
      ),
    ),
  )
}

export function canonicalizeExistingProjectPath(projectPath: string) {
  return assertProjectAllowed({ workspaceRoots: [], sessionIds: new Set() }, projectPath)
}
