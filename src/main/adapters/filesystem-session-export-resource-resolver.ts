import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionExportArtifactError } from '../errors'
import { SessionExportResourceResolver } from '../ports/session-export-resource-resolver'
import { isPathInsideDirectory } from '../utils/project-path-validation'
import { platformPathFor, runPlatformEffect } from '../platform/platform-services'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { openGuardedFile, type ProtectedFileHandle } from './protected-files/protected-files'

const MAX_BUNDLED_RESOURCE_BYTES = 256 * 1024 * 1024

function resourceError(operation: string, cause: unknown) {
  return new SessionExportArtifactError({
    operation,
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  })
}

function normalizeRelativePath(resourcePath: string) {
  const slashPath = resourcePath.replaceAll('\\', '/').trim()
  if (!slashPath || platformPathFor('posix').isAbsolute(slashPath)) {
    throw new Error('Bundled workspace resource path must be relative.')
  }
  const normalized = platformPathFor('posix').normalize(slashPath)
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new Error('Bundled workspace resource path cannot leave the Session workspace.')
  }
  return normalized.replace(/^\.\//, '')
}

/** A Promise step as an effect that fails with what the Promise rejected with. */
function attempt<A>(step: () => Promise<A>) {
  return Effect.tryPromise({ try: step, catch: (cause) => cause })
}

/**
 * Opens the descriptor first, then proves it is the same file the authorized canonical path
 * reaches. From then on the descriptor, not the path, is the authority. An ancestor swapped
 * before or during this sequence either resolves outside the workspace or reaches a file with
 * another device and inode, and is refused.
 */
function authorizedResource(
  workspaceRoot: string,
  candidate: string,
  relativePath: string,
  sourceHandle: ProtectedFileHandle,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const [opened, identity] = yield* attempt(() =>
      Promise.all([sourceHandle.status(), sourceHandle.exactIdentity()]),
    )
    if (opened.kind !== 'file') {
      return yield* Effect.fail(new Error('Bundled workspace resource must be a file.'))
    }
    if (opened.size > MAX_BUNDLED_RESOURCE_BYTES) {
      return yield* Effect.fail(
        new Error('Bundled workspace resource exceeds the 256 MiB safety limit.'),
      )
    }
    const sourcePath = yield* realPathAsStored(candidate)
    if (!isPathInsideDirectory(workspaceRoot, sourcePath)) {
      return yield* Effect.fail(
        new Error('Bundled workspace resource resolves outside the Session workspace.'),
      )
    }
    const linked = yield* fs.stat(sourcePath)
    if (linked.dev !== identity.device || !Option.contains(linked.ino, identity.inode)) {
      return yield* Effect.fail(
        new Error('Bundled workspace resource changed while it was being authorized.'),
      )
    }
    return {
      path: relativePath,
      sourceHandle,
      size: opened.size,
      identity: { dev: identity.device, ino: identity.inode },
    }
  })
}

/** Opens a workspace file for the export, refusing a link in its place and a FIFO or device. */
export function openFilesystemSessionExportResource(input: {
  readonly workspacePath: string
  readonly resourcePath: string
}) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const path = yield* Path.Path
      const workspaceRoot = yield* realPathAsStored(input.workspacePath)
      const relativePath = normalizeRelativePath(input.resourcePath)
      const candidate = path.resolve(workspaceRoot, relativePath)
      if (!isPathInsideDirectory(workspaceRoot, candidate)) {
        return yield* Effect.fail(
          new Error('Bundled workspace resource path cannot leave the Session workspace.'),
        )
      }
      const sourceHandle = yield* attempt(() => openGuardedFile(candidate))
      return yield* authorizedResource(workspaceRoot, candidate, relativePath, sourceHandle).pipe(
        Effect.onError(() => Effect.promise(() => sourceHandle.close().catch(() => undefined))),
      )
    }),
  )
}

function resolveResource(
  sql: SqlClient.SqlClient,
  input: {
    readonly sessionId: string
    readonly resource: { readonly path: string }
    readonly expectedWorkspacePath?: string
  },
) {
  return Effect.tryPromise({
    try: async () => {
      const rows = await Effect.runPromise(
        sql<{ readonly working_path: string; readonly lifecycle_state: string }>`
          SELECT workspace_resources.working_path, workspace_resources.lifecycle_state
          FROM session_workspace_bindings
          JOIN workspace_resources ON workspace_resources.id = session_workspace_bindings.workspace_id
          WHERE session_workspace_bindings.session_id = ${input.sessionId}
          LIMIT 1
        `,
      )
      const workspace = rows[0]
      if (!workspace) throw new Error('Session workspace not found.')
      if (workspace.lifecycle_state !== 'ready') throw new Error('Session workspace is not ready.')
      const liveWorkspacePath = await runPlatformEffect(realPathAsStored(workspace.working_path))
      if (input.expectedWorkspacePath && liveWorkspacePath !== input.expectedWorkspacePath) {
        throw new Error('Session workspace changed after export resource authorization.')
      }
      return openFilesystemSessionExportResource({
        workspacePath: input.expectedWorkspacePath ?? liveWorkspacePath,
        resourcePath: input.resource.path,
      })
    },
    catch: (cause) => resourceError('resolve-export-resource', cause),
  })
}

export const FilesystemSessionExportResourceResolverLive = Layer.effect(
  SessionExportResourceResolver,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return SessionExportResourceResolver.of({
      resolve: (input) => resolveResource(sql, input),
    })
  }),
)
