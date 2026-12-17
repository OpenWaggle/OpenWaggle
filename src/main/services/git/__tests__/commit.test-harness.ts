import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
/** Real-git fixtures for the commit tests: a repository with a linked worktree, and small git helpers. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach } from 'vitest'

const execFileAsync = promisify(execFile)

let repositoryPath: string | null = null

export async function git(cwd: string, args: readonly string[]) {
  const result = await execFileAsync('git', args, { cwd })
  return typeof result === 'string' ? result : (result.stdout ?? '')
}

export async function createRepositoryWithWorktree() {
  const repository = await mkdtemp(path.join(tmpdir(), 'openwaggle-commit-worktree-'))
  repositoryPath = repository
  await git(repository, ['init', '--initial-branch=main'])
  await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
  await git(repository, ['config', 'user.email', 'openwaggle@example.test'])
  await writeFile(path.join(repository, 'seed.txt'), 'seed\n')
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Initial commit'])

  // A linked worktree, laid out as a Session worktree is: a sibling directory on its
  // own branch, sharing the repository's refs.
  const worktree = path.join(repository, '..', `${path.basename(repository)}-wt`)
  await git(repository, ['worktree', 'add', '-b', 'ow/session-test', worktree, 'main'])
  return { repository, worktree }
}

afterEach(async () => {
  if (repositoryPath === null) return
  const worktree = path.join(repositoryPath, '..', `${path.basename(repositoryPath)}-wt`)
  await git(repositoryPath, ['worktree', 'remove', '--force', worktree]).catch(() => undefined)
  await rm(repositoryPath, { recursive: true, force: true })
  await rm(worktree, { recursive: true, force: true }).catch(() => undefined)
  repositoryPath = null
})

/**
 * Whether this filesystem treats two spellings of one name as the same file.
 *
 * Asked rather than assumed from the platform: developers here work on case-insensitive macOS while CI runs on
 * case-sensitive Linux, and a case-only rename is perfectly committable on the latter.
 */
export async function filesystemConflatesCase(directory: string) {
  const probe = path.join(directory, 'CaseProbe.tmp')
  await writeFile(probe, 'probe\n')
  try {
    await readFile(path.join(directory, 'caseprobe.tmp'), 'utf8')
    return true
  } catch {
    return false
  } finally {
    await rm(probe, { force: true })
  }
}

/** A repository with a submodule `library` at its commit; the library's source folder is gone. */
export async function createRepositoryWithSubmodule(submodulePath = 'library') {
  const { repository } = await createRepositoryWithWorktree()
  const library = path.join(repository, 'library-source')
  await mkdir(library)
  await git(library, ['init', '--initial-branch=main'])
  await writeFile(path.join(library, 'lib.txt'), 'lib\n')
  await git(library, ['add', 'lib.txt'])
  await git(library, ['-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-m', 'Library'])
  await git(repository, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    library,
    submodulePath,
  ])
  await git(repository, ['commit', '-m', 'Add the library'])
  await rm(library, { recursive: true, force: true })
  return repository
}
