import fs from 'node:fs/promises'
import path from 'node:path'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
} from './workspace-handoff-git.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']

/** A repository at `<temporaryRoot>/<name>-origin` with one committed file, `<name>.txt`. */
async function origin(temporaryRoot: string, name: string) {
  const created = path.join(temporaryRoot, `${name}-origin`)
  await git(temporaryRoot, ['init', '-b', 'main', created])
  await fs.writeFile(path.join(created, `${name}.txt`), 'one\n')
  await git(created, ['add', '.'])
  await gitAsTester(created, ['commit', '-m', 'one'])
  return created
}

/**
 * A repository whose submodule `lib` has a submodule of its own, `deep`, which has one too,
 * `deeper`. All are checked out, and each holds one file named after it. `folder` is `lib`'s.
 */
export async function repositoryWithNestedSubmodules() {
  const { temporaryRoot, repository } = await createHandoffRepository()
  const { folder } = await addSubmodule({ temporaryRoot, repository })
  const deeper = await origin(temporaryRoot, 'deeper')
  const deep = await origin(temporaryRoot, 'deep')
  await git(deep, [...FROM_A_FOLDER, 'submodule', 'add', deeper, 'deeper'])
  await gitAsTester(deep, ['commit', '-m', 'add deeper'])
  await git(folder, [...FROM_A_FOLDER, 'submodule', 'add', deep, 'deep'])
  await git(folder, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
  await gitAsTester(folder, ['commit', '-m', 'add deep'])
  await git(folder, ['push', '--quiet', 'origin', 'HEAD:refs/heads/with-deep'])
  await git(repository, ['commit', '--all', '-m', 'move lib'])
  return { temporaryRoot, repository, folder }
}
