/**
 * Git's file helpers on the platform services (ADR 0089): a real path as Node's `realpath` answers
 * it, whether a path exists, and an empty folder's removal. Git's own `/` paths use
 * `platformPathFor('posix')`, which reads the same on every system.
 *
 * A child script of the tests imports this file through `mutation-lock-file.ts`, so its own
 * imports name their files.
 */
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import { systemFailure } from '../../platform/file-system-in-system-words.ts'
import { isNotFound, withFileSystem } from '../../platform/platform-file-errors.ts'
import { realPathAsStored } from '../filesystem/real-path-as-stored.ts'
import { runPlatformEffect } from '../../platform/platform-services.ts'

/**
 * The real path of `target`, as Node's `realpath` answers it on every runtime: an empty path is
 * not found. Bun's file system answers the working folder for it, so code run by tests on Bun
 * took a folder Git did not name for its checkout. Each name is in the letter case the file
 * system stores, as Git prints its paths: callers compare it with Git's and with each other.
 */
export function realPathOf(target: string) {
  if (target === '') {
    const failure = systemFailure({
      tag: 'NotFound',
      code: 'ENOENT',
      description: 'no such file or directory',
      method: 'realPath',
      syscall: 'realpath',
      path: target,
    })
    return Promise.reject(failure)
  }
  return runPlatformEffect(realPathAsStored(target))
}

/** Whether anything is at `target` that this process may see, as `existsSync` answers. */
export function pathExists(target: string) {
  return withFileSystem((fs) => fs.access(target)).then(
    () => true,
    () => false,
  )
}

/**
 * Whether nothing is at `target` (`NotFound`). Unlike `pathExists`, any other failure to look, such
 * as a folder this process may not read, rejects: it says nothing about whether `target` is there.
 */
export function pathNotFound(target: string) {
  return withFileSystem((fs) => fs.lstat(target)).then(
    () => false,
    (error: unknown) => {
      if (isNotFound(error)) return true
      throw error
    },
  )
}

/**
 * Removes the folder at `folder` only while it is empty, as `rmdir` does: a file, a link or a
 * folder with anything in it stays, and the effect fails.
 */
export function removeEmptyFolder(fs: FileSystem.FileSystem, folder: string) {
  return fs.lstat(folder).pipe(
    Effect.flatMap((info) =>
      info.type === 'Directory'
        ? fs.remove(folder)
        : Effect.fail(
            systemFailure({
              tag: 'BadResource',
              code: 'ENOTDIR',
              description: 'not a directory',
              method: 'removeEmptyFolder',
              syscall: 'rmdir',
              path: folder,
            }),
          ),
    ),
  )
}
