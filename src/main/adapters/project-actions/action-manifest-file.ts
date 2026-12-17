import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { decodeUnknownExactOrThrow, parseJsonUnknown } from '@shared/schema'
import { actionManifestSchema } from '@shared/schemas/action-definitions'
import type { ActionManifest } from '@shared/types/action-definitions'
import { isEnoent, isNodeError } from '@shared/utils/node-error'
import { EMPTY_ACTION_MANIFEST } from '../../domain/project-action-catalog'
import type { WorkspaceDirectoryIdentity } from '../../domain/workspace-generation'
import { runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { linkExactIdentity } from '../protected-files/protected-files'
import { sha256 } from '../platform/hashing'
import { taskSource } from './task-source-files'
import { isPlatformFailure } from '../../platform/platform-file-errors'

const CONFIG_DIRECTORY = '.openwaggle'
const MANIFEST_SOURCE = '.openwaggle/actions.json'
const JSON_INDENT = 2

/** Nothing, or no folder, at the path: a missing entry, a file on the way there, a looping link. */
function isAbsentEntry(error: unknown) {
  return isEnoent(error) || isNodeError(error, 'ENOTDIR') || isNodeError(error, 'ELOOP')
}

/**
 * The folder's identity, or null when nothing, a file or a link is at that canonical path. The
 * birth time is the exact nanosecond value (`linkExactIdentity`), as rows have always stored it.
 */
export function actionWorkspaceIdentity(workspace: string) {
  return Effect.gen(function* () {
    const entry = yield* Effect.tryPromise({
      try: () => linkExactIdentity(workspace),
      catch: (error) => error,
    })
    if (entry.kind !== 'directory' || (yield* realPathAsStored(workspace)) !== workspace) {
      return null
    }
    const identity: WorkspaceDirectoryIdentity = {
      device: entry.device.toString(),
      inode: entry.inode.toString(),
      birthtime: entry.birthtimeNs.toString(),
    }
    return identity
  }).pipe(
    Effect.catchIf(
      (error) => isAbsentEntry(error) || isPlatformFailure(error, 'NotFound', 'BadResource'),
      () => Effect.succeed(null),
    ),
  )
}

/** The canonical path and directory instance must both survive an interrupted publication. */
export function readActionWorkspaceIdentity(workspace: string) {
  return runPlatformEffect(actionWorkspaceIdentity(workspace))
}

export function actionContentRevision(content: string | null) {
  return sha256(content === null ? 'missing' : `present:${content}`, 'hex')
}

export function serializeActionManifest(manifest: ActionManifest) {
  return `${JSON.stringify(decodeUnknownExactOrThrow(actionManifestSchema, manifest), null, JSON_INDENT)}\n`
}

/** What `lstat` finds at `path`, or null when nothing is there. */
function entryType(path: string) {
  return FileSystem.FileSystem.use((fs) => fs.lstat(path)).pipe(
    Effect.map((info) => info.type),
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.succeed(null),
    ),
  )
}

/** Broken links and unreadable files are errors, never empty configuration. */
export function readActionConfigSource(workspace: string, source: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const path = yield* Path.Path
      if ((yield* entryType(path.join(workspace, CONFIG_DIRECTORY))) === 'SymbolicLink') {
        return yield* Effect.fail(
          new Error(`${CONFIG_DIRECTORY} must be a directory, not a symbolic link.`),
        )
      }
      if ((yield* entryType(path.join(workspace, source))) === 'SymbolicLink') {
        return yield* Effect.fail(
          new Error(`${source} must be a regular file, not a symbolic link.`),
        )
      }
      return yield* taskSource(workspace, source)
    }),
  )
}

export async function readActionManifest(workspace: string) {
  const raw = await readActionConfigSource(workspace, MANIFEST_SOURCE)
  try {
    const manifest =
      raw === null
        ? EMPTY_ACTION_MANIFEST
        : decodeUnknownExactOrThrow(actionManifestSchema, parseJsonUnknown(raw))
    return { manifest, revision: actionContentRevision(raw) }
  } catch (cause) {
    throw new Error(
      `Invalid ${MANIFEST_SOURCE}: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    )
  }
}
