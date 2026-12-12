import fs from 'node:fs/promises'
import path from 'node:path'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'

/*
 * A submodule whose own index holds what no tree shows: a file Git is told not to look at
 * (assume-unchanged), one it is told to skip (skip-worktree), each with an edit, and a new file
 * marked to be added (`git add -N`).
 */

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
export const COMMITTED = 'as committed\n'
export const NOT_LOOKED_AT = 'edited, and Git is not to look\n'
export const SKIPPED = 'edited, and Git is to skip it\n'

/** A repository whose submodule `lib` holds `lib.txt`, `config.txt` and `local.txt`. */
export async function repositoryWithLibrary() {
  const { temporaryRoot, repository } = await createHandoffRepository()
  const library = path.join(temporaryRoot, 'lib-origin')
  await git(temporaryRoot, ['init', '-b', 'main', library])
  for (const name of ['lib.txt', 'config.txt', 'local.txt']) {
    await fs.writeFile(path.join(library, name), COMMITTED)
  }
  await git(library, ['add', '.'])
  await gitAsTester(library, ['commit', '-m', 'three files'])
  await stageSubmodule(repository, library, 'lib')
  await git(repository, ['commit', '-m', 'add the lib submodule'])
  return { temporaryRoot, repository, folder: path.join(repository, 'lib') }
}

/** Marks `config.txt` assume-unchanged and edits it. `git status` still reads clean. */
export async function editWhatGitDoesNotLookAt(folder: string, content = NOT_LOOKED_AT) {
  await git(folder, ['update-index', '--assume-unchanged', 'config.txt'])
  await fs.writeFile(path.join(folder, 'config.txt'), content)
}

/** Marks `local.txt` skip-worktree and edits it. */
export async function editWhatGitSkips(folder: string) {
  await git(folder, ['update-index', '--skip-worktree', 'local.txt'])
  await fs.writeFile(path.join(folder, 'local.txt'), SKIPPED)
}

/** A new file Git shows as added though nothing of it is staged. */
export async function planNewFile(folder: string) {
  await fs.writeFile(path.join(folder, 'planned.txt'), 'planned\n')
  await git(folder, ['add', '--intent-to-add', 'planned.txt'])
}

/** Another checkout of the repository at its HEAD, with the submodule checked out. */
export async function existingCheckout(temporaryRoot: string, repository: string) {
  const target = path.join(temporaryRoot, 'existing')
  await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
  await git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
  return target
}

/** The submodule of a checkout as Git reads it, and the files Git is told not to read. */
export async function submoduleIn(checkout: string) {
  const lib = path.join(checkout, 'lib')
  const read = (name: string) => fs.readFile(path.join(lib, name), 'utf8')
  return {
    project: await statusOf(checkout),
    status: await statusOf(lib),
    // `h` before a file Git is told not to look at, `S` before one it skips.
    marks: await git(lib, ['ls-files', '-v']),
    config: await read('config.txt'),
    local: await read('local.txt'),
  }
}
