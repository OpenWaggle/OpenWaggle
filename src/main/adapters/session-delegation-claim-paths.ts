import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Result from 'effect/Result'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { isMissingPath } from '../platform/platform-file-errors'
import { runPlatformEffect } from '../platform/platform-services'

interface WorkspacePathContext {
  readonly root: string
  readonly caseSensitive: boolean
}

export interface ResolvedDelegationClaimPath {
  readonly targetKey: string
  readonly caseSensitive: boolean
}

function flippedAsciiCase(value: string) {
  return value.replace(/[A-Za-z]/u, (character) =>
    character === character.toLowerCase() ? character.toUpperCase() : character.toLowerCase(),
  )
}

function detectCaseSensitive(root: string, exists: boolean) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const fs = yield* FileSystem.FileSystem
    if (!exists) return process.platform !== 'darwin' && process.platform !== 'win32'
    const name = path.basename(root)
    const alternateName = flippedAsciiCase(name)
    if (alternateName === name) return process.platform !== 'darwin' && process.platform !== 'win32'
    return yield* Effect.all(
      [fs.stat(root), fs.stat(path.join(path.dirname(root), alternateName))],
      { concurrency: 'unbounded' },
    ).pipe(
      Effect.map(
        ([original, alternate]) =>
          original.dev !== alternate.dev ||
          Option.getOrUndefined(original.ino) !== Option.getOrUndefined(alternate.ino),
      ),
      Effect.catchIf(isMissingPath, () => Effect.succeed(true)),
    )
  })
}

function workspaceContext(workingPath: string, caseSensitiveOverride: boolean | undefined) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const { root, exists } = yield* realPathAsStored(workingPath).pipe(
      Effect.map((real) => ({ root: real, exists: true })),
      Effect.catchIf(isMissingPath, () =>
        Effect.succeed({ root: path.resolve(workingPath), exists: false }),
      ),
    )
    const context: WorkspacePathContext = {
      root,
      caseSensitive: caseSensitiveOverride ?? (yield* detectCaseSensitive(root, exists)),
    }
    return context
  })
}

function resolveThroughExistingAncestor(candidate: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const suffix: string[] = []
    let cursor = candidate
    while (true) {
      const real = yield* Effect.result(realPathAsStored(cursor))
      if (Result.isSuccess(real)) return path.resolve(real.success, ...suffix)
      const parent = path.dirname(cursor)
      if (!isMissingPath(real.failure) || parent === cursor) return yield* Effect.fail(real.failure)
      suffix.unshift(path.basename(cursor))
      cursor = parent
    }
  })
}

function resolveClaimPath(context: WorkspacePathContext, relativePath: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const target = yield* resolveThroughExistingAncestor(path.resolve(context.root, relativePath))
    const relative = path.relative(context.root, target)
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return undefined
    }
    const portable = relative === '' ? '.' : relative.split(path.sep).join('/')
    return {
      targetKey: context.caseSensitive ? portable : portable.toLowerCase(),
      caseSensitive: context.caseSensitive,
    } satisfies ResolvedDelegationClaimPath
  })
}

/** Resolve aliases for conflict comparison without changing the claim path shown to users. */
export function createSessionDelegationClaimPathResolver(
  options: { caseSensitive?: boolean } = {},
) {
  const contexts = new Map<string, Promise<WorkspacePathContext>>()
  const targets = new Map<string, Promise<ResolvedDelegationClaimPath | undefined>>()
  return (workingPath: string, relativePath: string) => {
    const key = JSON.stringify([workingPath, relativePath])
    const cached = targets.get(key)
    if (cached) return cached
    let context = contexts.get(workingPath)
    if (!context) {
      context = runPlatformEffect(workspaceContext(workingPath, options.caseSensitive))
      contexts.set(workingPath, context)
    }
    const resolved = context.then((value) =>
      runPlatformEffect(resolveClaimPath(value, relativePath)),
    )
    targets.set(key, resolved)
    return resolved
  }
}
