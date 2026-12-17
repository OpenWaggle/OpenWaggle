import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { runPlatformEffect } from '../../../platform/platform-services'
import { runGit } from '../../git/run-git'

/**
 * Copy the real index into the scratch index, so the snapshot's `git add -A` only re-hashes files whose
 * stat data changed. Built from `read-tree HEAD` instead, the index had no stat data and every
 * tracked file was read and hashed again: seconds per turn in a large worktree, on the path that
 * holds the Run open after the agent has finished. The staged content it carries does not matter,
 * because `add -A` replaces it with the working tree. The copy keeps the source's mtime; a newer
 * one could make racily-clean entries look clean.
 *
 * Returns false when there is no index to copy (a fresh repository), and the caller falls back.
 */
export async function seedScratchIndex(projectPath: string, indexFile: string) {
  const located = await runGit(projectPath, [
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'index',
  ])
  const source = located.code === 0 ? located.stdout.trim() : ''
  if (!source) return false
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const sourceStat = yield* fs.stat(source)
      yield* fs.copyFile(source, indexFile)
      const now = new Date()
      yield* fs.utimes(
        indexFile,
        Option.getOrElse(sourceStat.atime, () => now),
        Option.getOrElse(sourceStat.mtime, () => now),
      )
      return true
    }).pipe(Effect.orElseSucceed(() => false)),
  )
}
