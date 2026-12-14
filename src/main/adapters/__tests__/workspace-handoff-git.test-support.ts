import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect } from 'vitest'
import { runGit } from '../git/run-git'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'

export const REAL_GIT_TEST_TIMEOUT_MS = 60_000

export async function git(cwd: string, args: string[]) {
  const result = await runGit(cwd, args)
  if (result.code !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

/** A repository with one commit holding `src/e.txt` and `old.txt`, in a temporary root. */
export async function createHandoffRepository() {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-handoff-config-'))
  const repository = path.join(temporaryRoot, 'repository')
  await fs.mkdir(path.join(repository, 'src'), { recursive: true })
  await git(repository, ['init', '-b', 'main'])
  await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
  await git(repository, ['config', 'user.email', 'test@openwaggle.local'])
  await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'one\n')
  await fs.writeFile(path.join(repository, 'old.txt'), 'moved\n')
  await git(repository, ['add', '.'])
  await git(repository, ['commit', '-m', 'initial'])
  return { temporaryRoot, repository }
}

/** Hands the repository's Workspace off to a new worktree, which it returns. */
export async function handOffToNewWorktree(input: {
  readonly temporaryRoot: string
  readonly repository: string
  readonly projectPath?: string
}) {
  const projectPath = input.projectPath ?? input.repository
  const seed = await captureWorkspaceHandoffSeed({
    projectPath,
    workingPath: input.repository,
    workspaceId: 'workspace-config',
  })
  const target = path.join(input.temporaryRoot, 'target')
  // As the birth of a Session's worktree creates one when a handoff waits for it.
  const created = await createGitWorktree(
    input.repository,
    { path: target, branch: 'ow/session-workspace-config', baseRef: seed.sourceHead },
    { withoutLfsDownloads: true },
  )
  expect(created.ok).toBe(true)
  await applyWorkspaceHandoffSeed({
    projectPath,
    workingPath: target,
    sourceHead: seed.sourceHead,
    snapshotRef: seed.snapshotRef,
  })
  return target
}

/** `-c` options giving Git the tester's identity, which a runner's Git may not have at all. */
export const TEST_IDENTITY = [
  '-c',
  'user.name=OpenWaggle Test',
  '-c',
  'user.email=test@openwaggle.local',
]

/** Runs Git in a submodule of the test repository, which has no identity of its own. */
export function gitAsTester(cwd: string, args: string[]) {
  return git(cwd, [...TEST_IDENTITY, ...args])
}

/**
 * Adds a submodule to the repository and commits it: a clone of a library with one commit that
 * holds `lib.txt`, on its `main` branch, with the library as its `origin`.
 */
export async function addSubmodule(
  input: { readonly temporaryRoot: string; readonly repository: string },
  name = 'lib',
) {
  const library = path.join(input.temporaryRoot, `${name}-origin`)
  await git(input.temporaryRoot, ['init', '-b', 'main', library])
  await fs.writeFile(path.join(library, 'lib.txt'), 'one\n')
  await git(library, ['add', '.'])
  await gitAsTester(library, ['commit', '-m', 'one'])
  await stageSubmodule(input.repository, library, name)
  await git(input.repository, ['commit', '-m', `add the ${name} submodule`])
  return { library, folder: path.join(input.repository, name) }
}

/** `git submodule add`, left staged. The test's own setup may clone from a folder. */
export async function stageSubmodule(repository: string, library: string, name: string) {
  await git(repository, ['-c', 'protocol.file.allow=always', 'submodule', 'add', library, name])
}

/** Commits an edit of `lib.txt` in a submodule's checkout and returns the new commit. */
export async function commitInSubmodule(folder: string, content: string) {
  await fs.writeFile(path.join(folder, 'lib.txt'), content)
  await gitAsTester(folder, ['commit', '--all', '-m', content.trim()])
  return git(folder, ['rev-parse', 'HEAD'])
}

/** The refs OpenWaggle keeps in a repository, one per line. */
export function openWaggleRefs(repositoryPath: string) {
  return git(repositoryPath, ['for-each-ref', '--format=%(refname)', 'refs/openwaggle'])
}

const FULL_STATUS = [
  'status',
  '--porcelain=v1',
  '--untracked-files=all',
  '--ignore-submodules=none',
]

/** What `git status` prints for a checkout, every untracked file and submodule change included. */
export function statusOf(checkout: string) {
  return git(checkout, FULL_STATUS)
}

/** A checkout's status, and its submodule's commit, branch and status when that is checked out. */
export async function projectState(checkout: string, name = 'lib') {
  const folder = path.join(checkout, name)
  const populated = await fs.stat(path.join(folder, '.git')).then(
    () => true,
    () => false,
  )
  const branch = populated ? await runGit(folder, ['symbolic-ref', '--quiet', 'HEAD']) : null
  return {
    status: await statusOf(checkout),
    submodule: populated
      ? {
          head: await git(folder, ['rev-parse', 'HEAD']),
          branch: branch?.code === 0 ? branch.stdout.trim() : null,
          status: await statusOf(folder),
        }
      : null,
  }
}

/** Every file under a folder, as paths from it, with the folders that hold nothing. */
export async function filesUnder(folder: string) {
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true })
  return entries
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
    .toSorted()
}

/** The folder Git makes for a checkout's own refs, and keeps, empty, once the last one is deleted. */
const OWN_REFS_FOLDER = 'refs/worktree'

/**
 * Every file of a checkout's own Git directory, by name. An apply records itself in a ref of the
 * checkout while it runs: the ref would be listed, the empty folder Git keeps after it is not.
 */
export async function gitDirFiles(checkout: string) {
  const gitDir = await git(checkout, ['rev-parse', '--absolute-git-dir'])
  return (await filesUnder(gitDir)).filter((name) => name !== OWN_REFS_FOLDER)
}

/**
 * Every file of a checkout and of its own Git directory, by name, with its state. Reading a
 * checkout writes objects and Git logs what it does, so neither is listed.
 */
export async function everythingIn(checkout: string) {
  return {
    state: await projectState(checkout),
    files: await filesUnder(checkout),
    gitDir: (await gitDirFiles(checkout)).filter(
      (name) => !/(^|\/)(logs|objects)(\/|$)/u.test(name),
    ),
  }
}
