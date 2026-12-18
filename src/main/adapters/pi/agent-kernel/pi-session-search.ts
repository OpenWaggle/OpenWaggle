import type { SessionDetail } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { runPlatformEffect } from '../../../platform/platform-services'
import { piSessionSearchDirectories, resolveSessionWorkingPath } from './session-manager'

/** Where a Run of `session` would run; undefined when there is none, as once its worktree is gone. */
export function runDirectoryOf(session: SessionDetail) {
  return resolveSessionWorkingPath(session).catch(() => undefined)
}

function isUnsearchable(folder: string) {
  return FileSystem.FileSystem.use((fs) => fs.readDirectory(folder)).pipe(
    Effect.as(false),
    Effect.catch((error) => Effect.succeed(error.reason._tag === 'PermissionDenied')),
  )
}

/**
 * A folder the Session's Pi files are looked for in that may not be read, so it may hold a copy
 * of a deleted file: which file a Run would continue is then unknown.
 */
export async function unsearchablePiSessionFolder(session: SessionDetail, runDirectory?: string) {
  const directories = await piSessionSearchDirectories(
    session,
    runDirectory ?? (await runDirectoryOf(session)),
  )
  return runPlatformEffect(
    Effect.findFirst(directories, isUnsearchable).pipe(Effect.map(Option.getOrUndefined)),
  )
}
