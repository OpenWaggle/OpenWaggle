import { platformPath } from '../../platform/platform-services'
import * as Effect from 'effect/Effect'
import { makeAsyncContext } from '../platform/async-context'
import { removeEmptyFolder } from './platform-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * A Workspace handoff keeps refs of its own in a submodule's repository and moves the checkout
 * the target has of it: `fetch`, `read-tree`, `update-ref`, `symbolic-ref`, `update-index`. That
 * is OpenWaggle's internal bookkeeping, and the person's hooks are for the person's changes: a
 * `reference-transaction` hook that mirrors or refuses refs, or a `post-index-change` hook that
 * rebuilds something after a checkout, would run once for each of those commands, and one that
 * fails or waits would stop the handoff in the middle of a submodule.
 *
 * So those commands run with `core.hooksPath` pointed at an empty folder of OpenWaggle's, made
 * for the one piece of work inside a Git directory the handoff already writes. Git documents no
 * setting that switches hooks off; it looks for every hook in that one folder, in place of the
 * repository's own `hooks` and of a folder the person set for all their repositories. An empty
 * folder reads the same on every system, which `/dev/null` does not promise on Windows.
 *
 * The setting is an option of each Git child started inside the work and is written nowhere, so
 * nothing the person runs changes, and neither does a command this app runs outside that work:
 * a commit, a ref in the project's own repository, or a `git status` that refreshes an index.
 */

const NO_HOOKS_FOLDER = 'openwaggle-no-hooks'

/** The empty folder the Git children of the current piece of work look for their hooks in. */
const scopes = makeAsyncContext<string>()

/**
 * The options a Git child started now takes before its own arguments: the ones that leave it
 * without a hook inside {@link withoutPersonHooks}, none outside.
 */
export function gitChildHookOptions() {
  const folder = scopes.get()
  return folder === undefined ? [] : ['-c', `core.hooksPath=${folder}`]
}

/** Removes the empty folders under `root`, then `root` itself once it is empty. */
function removeEmptyFolders(root: string) {
  const path = platformPath()
  // `remove` without `recursive` removes a folder only while it is empty.
  return withFileSystem((fs) =>
    Effect.gen(function* () {
      const names = yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => []))
      yield* Effect.forEach(
        names,
        (name) => Effect.ignore(removeEmptyFolder(fs, path.join(root, name))),
        {
          concurrency: 'unbounded',
          discard: true,
        },
      )
      yield* Effect.ignore(removeEmptyFolder(fs, root))
    }),
  )
}

/**
 * Runs `work` so that no Git child it starts runs a hook: not one of the repository it runs in,
 * and not one from a hooks folder the person configured. The folder those children are pointed
 * at is made in `gitDir` under a name of its own, so nothing else can have put a file in it, and
 * is removed afterwards with any that a stopped process left. Work started inside other such
 * work shares its folder.
 *
 * Nothing is made where no Git directory is, and the folder of another piece of work that still
 * runs may be removed with the rest: Git finds no hook under a folder that is not there either.
 */
export async function withoutPersonHooks<Result>(gitDir: string, work: () => Promise<Result>) {
  if (scopes.get() !== undefined) return work()
  const root = platformPath().join(gitDir, NO_HOOKS_FOLDER)
  const folder = platformPath().join(root, globalThis.crypto.randomUUID())
  await withFileSystem((fs) =>
    Effect.andThen(Effect.ignore(fs.makeDirectory(root)), Effect.ignore(fs.makeDirectory(folder))),
  )
  try {
    return await scopes.run(folder, work)
  } finally {
    await removeEmptyFolders(root)
  }
}
